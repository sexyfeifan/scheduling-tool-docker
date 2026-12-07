const path = require('path');
const fsNative = require('fs');
const fs = fsNative.promises;
const { randomUUID } = require('node:crypto');

const {
  APP_CREATE_DATE,
  APP_VERSION,
  BACKUP_DIR,
  DATA_DIR,
  HISTORY_DAILY_LIMIT,
  HISTORY_RETENTION_DAYS,
  SCHEMA_VERSION
} = require('../config');
const logger = require('../logger');
const {
  DEFAULT_SETTINGS,
  normalizeScheduleList,
  normalizeSettingsPayload,
  normalizeVersionData,
  generateId
} = require('../utils/normalize');
const { getPendingSqliteMigrations, runSqliteMigrations } = require('./migrator');

function createSqliteStore(options = {}) {
  const dataDir = options.dataDir || DATA_DIR;
  const backupDir = options.backupDir || BACKUP_DIR;
  const dbPath = path.join(dataDir, 'app.db');
  const historyDailyLimit = Number(options.historyDailyLimit ?? HISTORY_DAILY_LIMIT);
  const historyRetentionDays = Number(options.historyRetentionDays ?? HISTORY_RETENTION_DAYS);

  let db = null;
  let initialization;
  let restoring = false;

  function getDb() {
    if (!db) {
      throw new Error('数据库未初始化，请先调用 ensureBootstrapFiles()');
    }
    return db;
  }

  async function ensureBootstrapFiles() {
    if (!initialization) {
      initialization = bootstrap().catch(error => {
        if (db?.open) db.close();
        db = null;
        initialization = undefined;
        throw error;
      });
    }
    return initialization;
  }

  async function bootstrap() {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(backupDir, { recursive: true });
    // Ensure SQLite temp directory exists (set via TMPDIR env var)
    const tmpDir = path.join(dataDir, '.tmp');
    await fs.mkdir(tmpDir, { recursive: true });

    // Verify the data directory is actually writable before proceeding.
    try {
      const probe = path.join(dataDir, `.write_probe_${process.pid}`);
      await fs.writeFile(probe, '', 'utf8');
      await fs.unlink(probe);
    } catch (err) {
      throw new Error(`数据目录不可写 (${dataDir})，请检查 Docker volume 挂载是否正确: ${err.message}`);
    }

    // Lazy-require so the module loads even when better-sqlite3 isn't installed yet
    const databaseExisted = fsNative.existsSync(dbPath);
    const Database = require('better-sqlite3');
    db = new Database(dbPath);

    // WAL mode for concurrent readers + single writer
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    // Use memory for temp tables to avoid /tmp space issues in Docker
    db.pragma('temp_store = MEMORY');

    db.exec(`
      CREATE TABLE IF NOT EXISTS schedules (
        date TEXT PRIMARY KEY,
        id   TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS version (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        ts          TEXT    NOT NULL,
        action      TEXT    NOT NULL,
        date        TEXT,
        detail      TEXT,
        before_json TEXT,
        after_json  TEXT
      );
    `);

    // 任何既有数据库迁移前都先生成一致性快照。
    const pendingMigrations = databaseExisted ? getPendingSqliteMigrations(db) : [];
    if (pendingMigrations.length > 0) {
      const createdAt = new Date().toISOString();
      const stamp = createdAt.replace(/[:.]/g, '-');
      const pendingDir = await fs.mkdtemp(path.join(backupDir, '.pending-migration-'));
      try {
        const snapshotPath = path.join(pendingDir, 'app.db');
        await db.backup(snapshotPath);
        const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
        let counts;
        try {
          if (!snapshot.pragma('quick_check').every(row => row.quick_check === 'ok')) throw new Error('升级前数据库副本校验失败');
          counts = snapshot.prepare(`SELECT COUNT(*) AS dates, COALESCE(SUM(json_array_length(data)), 0) AS projects,
            (SELECT COUNT(*) FROM history) AS history FROM schedules`).get();
        } finally { snapshot.close(); }
        await fs.writeFile(path.join(pendingDir, 'manifest.json'), JSON.stringify({
          createdAt, database: 'app.db', counts, pendingMigrations: pendingMigrations.map(item => item.version)
        }, null, 2), { mode: 0o600 });
        await fs.rename(pendingDir, path.join(backupDir, `before_migration_${stamp}_${randomUUID()}`));
      } catch (error) {
        await fs.rm(pendingDir, { recursive: true, force: true });
        throw error;
      }
    }

    // Run SQLite schema migrations
    runSqliteMigrations(db);

    // Seed default settings if absent
    const settingsRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('main');
    if (!settingsRow) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
        .run('main', JSON.stringify(DEFAULT_SETTINGS));
    }

    // Seed default version if absent
    const versionRow = db.prepare('SELECT value FROM version WHERE key = ?').get('main');
    if (!versionRow) {
      db.prepare('INSERT INTO version (key, value) VALUES (?, ?)')
        .run('main', JSON.stringify({
          version: APP_VERSION,
          createDate: APP_CREATE_DATE,
          buildDate: new Date().toISOString().split('T')[0]
        }));
    }

    // One-time migration from JSON flat files if they exist and DB is fresh
    await migrateFromJsonIfNeeded(databaseExisted);
    getDataEpoch();
  }

  async function migrateFromJsonIfNeeded(databaseExisted) {
    const jsonSchedules = path.join(dataDir, 'schedules.json');
    const jsonSettings = path.join(dataDir, 'settings.json');

    const schedulesExist = fsNative.existsSync(jsonSchedules);
    const settingsExist = fsNative.existsSync(jsonSettings);

    const marker = db.prepare('SELECT value FROM version WHERE key = ?').get('legacy_json_state');
    if (marker?.value === 'complete') return;
    const mark = state => db.prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)').run('legacy_json_state', state);
    // Existing SQLite data is authoritative, including an intentionally empty DB.
    if ((databaseExisted && !marker) || (!schedulesExist && !settingsExist)) { mark('complete'); return; }
    mark('pending');
    const unwrap = raw => raw && raw.schemaVersion && Object.hasOwn(raw, 'data') ? raw.data : raw;
    const rawSchedules = schedulesExist ? fsNative.readFileSync(jsonSchedules, 'utf8') : null;
    const rawSettings = settingsExist ? fsNative.readFileSync(jsonSettings, 'utf8') : null;
    function parseLegacyFile(raw, file, fallback) {
      if (raw === null) return fallback;
      try { return unwrap(JSON.parse(raw)); }
      catch (error) { throw new Error(`旧版文件 ${path.basename(file)} 无效：${error.message}`, { cause: error }); }
    }
    const source = {
      schedules: parseLegacyFile(rawSchedules, jsonSchedules, []),
      settings: parseLegacyFile(rawSettings, jsonSettings, {})
    };
    require('./backupFormat').validateBackupData(source);
    const snapshotDir = await fs.mkdtemp(path.join(backupDir, 'before_json_import_'));
    if (rawSchedules !== null) await fs.writeFile(path.join(snapshotDir, 'schedules.json'), rawSchedules, { mode: 0o600 });
    if (rawSettings !== null) await fs.writeFile(path.join(snapshotDir, 'settings.json'), rawSettings, { mode: 0o600 });
    db.transaction(() => {
      writeSchedules(source.schedules);
      if (settingsExist) writeSettings(source.settings);
      mark('complete');
    })();
    logger.info('旧 JSON 数据已一次性迁移，原文件和迁移前副本保留');
  }

  function decodeSchedule(row) {
    return { ...JSON.parse(row.extra_json), id: row.id, date: row.date, projects: JSON.parse(row.data) };
  }

  function readSchedules({ startDate, endDate } = {}) {
    const clauses = [], values = [];
    if (startDate) { clauses.push('date >= ?'); values.push(startDate); }
    if (endDate) { clauses.push('date <= ?'); values.push(endDate); }
    const rows = getDb().prepare(`SELECT id, date, data, extra_json FROM schedules${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY date ASC`).all(...values);
    return rows.map(decodeSchedule);
  }

  function readScheduleByDate(date) {
    const row = getDb().prepare('SELECT id, date, data, extra_json FROM schedules WHERE date = ?').get(date);
    return row ? decodeSchedule(row) : null;
  }

  function writeSchedules(schedules) {
    const normalized = normalizeScheduleList(schedules, { preserve: true });
    const upsert = getDb().prepare('INSERT OR REPLACE INTO schedules (date, id, data, extra_json) VALUES (?, ?, ?, ?)');
    const del = getDb().prepare('DELETE FROM schedules WHERE date = ?');
    const existingDates = new Set(getDb().prepare('SELECT date FROM schedules').all().map(r => r.date));
    const incomingDates = new Set(normalized.map(s => s.date));

    const txn = getDb().transaction(() => {
      for (const { date, id, projects, ...extra } of normalized) {
        upsert.run(date, id, JSON.stringify(projects), JSON.stringify(extra));
      }
      for (const date of existingDates) {
        if (!incomingDates.has(date)) del.run(date);
      }
      incrementContentRevision();
    });
    txn();
  }

  function writeScheduleDate(date, id, projects) {
    getDb().transaction(() => {
      getDb().prepare(`
        INSERT INTO schedules (date, id, data) VALUES (?, ?, ?)
        ON CONFLICT(date) DO UPDATE SET id = excluded.id, data = excluded.data
      `).run(date, id, JSON.stringify(projects));
      incrementContentRevision();
    })();
    // Periodic WAL checkpoint to prevent WAL file from growing unbounded
    if (!getDb().inTransaction) {
      try { getDb().pragma('wal_checkpoint(PASSIVE)'); } catch (_) {}
    }
  }

  function deleteScheduleDate(date) {
    getDb().transaction(() => { getDb().prepare('DELETE FROM schedules WHERE date = ?').run(date); incrementContentRevision(); })();
  }

  function writeChangedScheduleDates(changes) {
    getDb().transaction(() => {
      const hasExtensions = getDb().prepare("SELECT 1 FROM schedules WHERE date = ? AND extra_json <> '{}'");
      for (const { date, id, projects } of changes) {
        if (projects.length || hasExtensions.get(date)) writeScheduleDate(date, id, projects);
        else deleteScheduleDate(date);
      }
    }).immediate();
  }

  function readSettings() {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('main');
    return normalizeSettingsPayload(row ? JSON.parse(row.value) : DEFAULT_SETTINGS);
  }

  function writeSettings(settings) {
    const normalized = normalizeSettingsPayload(settings);
    getDb().transaction(() => {
      getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('main', JSON.stringify(normalized));
      getDb().prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)').run('settings_revision', String(getSettingsRevision() + 1));
      incrementContentRevision();
    })();
  }

  function getSettingsRevision() {
    return Number(getDb().prepare('SELECT value FROM version WHERE key = ?').get('settings_revision')?.value || 0);
  }

  function getDataEpoch() {
    let value = getDb().prepare('SELECT value FROM version WHERE key = ?').get('data_epoch')?.value;
    if (!value) { value = generateId('dataset'); getDb().prepare('INSERT INTO version (key, value) VALUES (?, ?)').run('data_epoch', value); }
    return value;
  }

  function rotateDataEpoch() {
    getDb().prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)').run('data_epoch', generateId('dataset'));
  }

  function incrementContentRevision() {
    getDb().prepare("INSERT INTO version (key, value) VALUES ('content_revision', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1").run();
  }
  function getContentRevision() { return getDb().prepare("SELECT value FROM version WHERE key = 'content_revision'").get()?.value || '0'; }
  const historyKeys = new Set(['id', 'ts', 'action', 'date', 'detail', 'before_json', 'after_json', 'category', 'ip', 'user_agent']);
  function decodeHistory(record) {
    const { extra_json, ...known } = record;
    return { ...(extra_json ? JSON.parse(extra_json) : {}), ...known };
  }
  function protectRestoredHistory() {
    const max = getDb().prepare('SELECT COALESCE(MAX(id), 0) AS value FROM history').get().value;
    getDb().prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)').run('protected_history_id', String(max));
  }

  function protectHistoryOnReleaseStartup() {
    getDb().transaction(() => {
      const read = getDb().prepare('SELECT value FROM version WHERE key = ?');
      const marker = 'history_protected_app_version';
      if (read.get(marker)?.value === APP_VERSION) return;

      const newest = getDb().prepare('SELECT COALESCE(MAX(id), 0) AS id FROM history').get().id;
      const protectedId = Number(read.get('protected_history_id')?.value || 0);
      const write = getDb().prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)');
      write.run('protected_history_id', String(Math.max(newest, protectedId)));
      write.run(marker, APP_VERSION);
    }).immediate();
  }

  function readVersion() {
    const row = getDb().prepare('SELECT value FROM version WHERE key = ?').get('main');
    const v = normalizeVersionData(row ? JSON.parse(row.value) : {});
    if (!v.buildDate) {
      v.buildDate = new Date().toISOString().split('T')[0];
      writeVersion(v);
    }
    return v;
  }

  function writeVersion(version) {
    const normalized = normalizeVersionData(version);
    getDb().prepare('INSERT OR REPLACE INTO version (key, value) VALUES (?, ?)')
      .run('main', JSON.stringify(normalized));
  }

  function appendHistory({ action, date, before, after, detail, category, ip, user_agent }, { required = false } = {}) {
    try {
      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);
      const protectedId = Number(getDb().prepare("SELECT value FROM version WHERE key = 'protected_history_id'").get()?.value || 0);

      // 控制单日记录上限，防止异常请求持续膨胀数据库。
      const todayCount = getDb().prepare(
        "SELECT COUNT(*) as c FROM history WHERE ts LIKE ? AND id > ?"
      ).get(todayStr + '%', protectedId).c;

      if (historyDailyLimit > 0 && todayCount >= historyDailyLimit) {
        // 删除今天最早的记录，为新记录腾出空间
        const oldest = getDb().prepare(
          "SELECT id FROM history WHERE ts LIKE ? AND id > ? ORDER BY ts ASC LIMIT 1"
        ).get(todayStr + '%', protectedId);
        if (oldest) {
          getDb().prepare('DELETE FROM history WHERE id = ?').run(oldest.id);
        }
      }

      getDb().prepare(
        'INSERT INTO history (ts, action, date, detail, before_json, after_json, category, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        now.toISOString(),
        String(action),
        date || null,
        detail || null,
        before !== undefined ? JSON.stringify(before) : null,
        after !== undefined ? JSON.stringify(after) : null,
        category || 'system',
        ip || null,
        user_agent || null
      );

      const retentionBoundary = new Date(
        now.getTime() - historyRetentionDays * 24 * 60 * 60 * 1000
      ).toISOString();
      if (historyRetentionDays > 0) getDb().prepare('DELETE FROM history WHERE ts < ? AND id > ?').run(retentionBoundary, protectedId);
    } catch (err) {
      if (required) throw err;
      logger.error(err, 'appendHistory failed');
    }
  }

  function clearHistory() {
    getDb().prepare('DELETE FROM history').run();
    getDb().prepare("DELETE FROM version WHERE key = 'protected_history_id'").run();
  }

  // 根据 action 描述自动推断旧记录的 category
  function inferCategory(record) {
    if (record.category && record.category !== 'system') return record.category;
    const action = (record.action || '').toLowerCase();
    // The category column was added with a 'system' default. For those
    // records, infer from the original action without considering user data
    // in the details of actual system events.
    const text = record.category === 'system' ? action : action + ' ' + (record.detail || '').toLowerCase();
    if (/删除|创建|编辑|排期|批量|移动|复制|排序/.test(text)) return 'schedule';
    if (/设置|模板|职能|平台|类型|密码|分享|访问控制/.test(text)) return 'settings';
    if (/密码|验证|登录|解锁/.test(text)) return 'access';
    if (/错误|失败|异常|崩溃|validation/.test(text)) return 'error';
    if (/启动|加载|清理|更新|备份|恢复|迁移/.test(text)) return 'system';
    return 'system';
  }

  function readHistory({ limit = 100, date, category } = {}) {
    const values = [];
    const conditions = [];
    if (date) {
      conditions.push('date = ?');
      values.push(date);
    }
    if (category) {
      conditions.push("(category = ? OR category IS NULL OR category IN ('', 'system'))");
      values.push(category);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM history${where} ORDER BY ts DESC, id DESC`;
    const decode = (row) => ({ ...decodeHistory(row), category: inferCategory(row) });
    if (!category) return getDb().prepare(sql + ' LIMIT ?').all(...values, limit).map(decode);

    const matches = [];
    for (const row of getDb().prepare(sql).iterate(...values)) {
      const record = decode(row);
      if (record.category !== category) continue;
      matches.push(record);
      if (matches.length === limit) break;
    }
    return matches;
  }

  function readAllHistory() {
    return getDb().prepare('SELECT * FROM history ORDER BY id ASC').all().map(decodeHistory);
  }

  function replaceHistory(records = []) {
    const insert = getDb().prepare(
      'INSERT INTO history (id, ts, action, date, detail, before_json, after_json, category, ip, user_agent, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const transaction = getDb().transaction(() => {
      getDb().prepare('DELETE FROM history').run();
      const valid = records.filter(record => record && typeof record === 'object' && record.ts && record.action);
      // Reserve all IDs from the document before SQLite assigns IDs to
      // legacy rows. Otherwise a mixed document could assign a row's ID
      // to an earlier record that did not have one.
      const knownIds = valid.filter(record => Number.isInteger(record.id));
      const generatedIds = valid.filter(record => !Number.isInteger(record.id));
      for (const record of [...knownIds, ...generatedIds]) {
        insert.run(
          Number.isInteger(record.id) ? record.id : null,
          String(record.ts),
          String(record.action),
          record.date || null,
          record.detail || null,
          record.before_json || null,
          record.after_json || null,
          record.category || 'system',
          record.ip || null,
          record.user_agent || null,
          JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !historyKeys.has(key))))
        );
      }
    });
    transaction();
  }

  function createSnapshot({ includeHistory = true } = {}) {
    const snapshot = {
      settings: readSettings(),
      schedules: readSchedules(),
      version: readVersion()
    };
    if (includeHistory) snapshot.history = readAllHistory();
    return snapshot;
  }

  function getOperationalStatus() {
    const snapshot = createSnapshot({ includeHistory: false });
    return {
      dataDir,
      backupDir,
      schedulesCount: snapshot.schedules.length,
      templateCount: snapshot.settings.projectTemplates.length,
      shareEnabled: Boolean(snapshot.settings.access && snapshot.settings.access.shareEnabled)
    };
  }

  function databaseQuickCheck() {
    const rows = getDb().pragma('quick_check');
    return rows.length > 0 && rows.every(row => row.quick_check === 'ok');
  }

  async function getReadinessStatus() {
    let database = false;
    let dataStorage = false;
    let backupStorage = false;
    try { database = databaseQuickCheck(); } catch (_) {}
    try {
      await fs.access(dataDir, fsNative.constants.R_OK | fsNative.constants.W_OK);
      dataStorage = true;
    } catch (_) {}
    try {
      await fs.access(backupDir, fsNative.constants.R_OK | fsNative.constants.W_OK);
      backupStorage = true;
    } catch (_) {}

    return {
      ready: database && dataStorage && backupStorage,
      checks: {
        database: database ? 'ok' : 'failed',
        dataStorage: dataStorage ? 'ok' : 'failed',
        backupStorage: backupStorage ? 'ok' : 'failed'
      }
    };
  }

  async function getDiagnostics() {
    const snapshot = createSnapshot({ includeHistory: false });
    const readiness = await getReadinessStatus();
    const historyCount = getDb().prepare('SELECT COUNT(*) AS count FROM history').get().count;
    const migrations = getDb().prepare(
      'SELECT version, description, applied_at AS appliedAt FROM schema_migrations ORDER BY version ASC'
    ).all();

    async function fileSize(filePath) {
      try { return (await fs.stat(filePath)).size; } catch (_) { return 0; }
    }

    async function filesystemStatus(dirPath) {
      const stats = await fs.statfs(dirPath);
      return {
        path: dirPath,
        freeBytes: stats.bavail * stats.bsize,
        totalBytes: stats.blocks * stats.bsize
      };
    }

    return {
      readiness,
      database: {
        path: dbPath,
        quickCheck: databaseQuickCheck() ? 'ok' : 'failed',
        sizeBytes: await fileSize(dbPath),
        walSizeBytes: await fileSize(`${dbPath}-wal`),
        schemaVersion: SCHEMA_VERSION,
        migrations
      },
      data: {
        schedulesCount: snapshot.schedules.length,
        projectsCount: snapshot.schedules.reduce((sum, schedule) => sum + schedule.projects.length, 0),
        templatesCount: snapshot.settings.projectTemplates.length,
        historyCount,
        historyDailyLimit,
        historyRetentionDays
      },
      storage: {
        data: await filesystemStatus(dataDir),
        backups: await filesystemStatus(backupDir)
      }
    };
  }

  // Compatibility shim: write arbitrary JSON files (used by backupService)
  async function writeJsonWithBackup(filePath, data) {
    const payload = JSON.stringify(data, null, 2);
    const fsP = require('fs').promises;
    await fsP.mkdir(path.dirname(filePath), { recursive: true });
    await fsP.writeFile(filePath, payload, 'utf8');
    await fsP.writeFile(`${filePath}.bak`, payload, 'utf8');
  }

  return {
    backupDir,
    dataDir,
    dbPath,
    get db() { return db; },
    ensureBootstrapFiles,
    getDiagnostics,
    getOperationalStatus,
    getReadinessStatus,
    databaseQuickCheck,
    paths: {},
    readSchedules,
    readScheduleByDate,
    writeSchedules,
    writeScheduleDate,
    writeChangedScheduleDates,
    deleteScheduleDate,
    readSettings,
    writeSettings,
    getSettingsRevision,
    getDataEpoch,
    getContentRevision,
    protectRestoredHistory,
    protectHistoryOnReleaseStartup,
    getHistoryPolicy: () => ({ dailyLimit: historyDailyLimit, retentionDays: historyRetentionDays, importedHistoryProtected: true }),
    rotateDataEpoch,
    isRestoring: () => restoring,
    beginRestore() { if (restoring) throw Object.assign(new Error('恢复正在进行，请稍后重试'), { status: 423 }); restoring = true; },
    endRestore() { restoring = false; },
    readVersion,
    writeVersion,
    appendHistory,
    clearHistory,
    readHistory,
    readAllHistory,
    replaceHistory,
    createSnapshot,
    writeJsonWithBackup
  };
}

module.exports = { createSqliteStore };
