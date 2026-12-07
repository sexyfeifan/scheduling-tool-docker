const fs = require('fs').promises;
const path = require('path');
const os = require('node:os');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { atomicWriteJson } = require('./atomicFile');

const { APP_CREATE_DATE, APP_VERSION, BACKUP_RETENTION_COUNT, BUILD_DATE } = require('../config');
const logger = require('../logger');
const { createBackupDocument, inspectBackupDocument } = require('./backupFormat');

function isSafeBackupSegment(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]+$/.test(value);
}

function createBackupFolderName(prefix = 'backup') {
  // 使用东八区（UTC+8）时间
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const local = new Date(utcMs + 8 * 3600000);
  const year = local.getFullYear();
  const month = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  const hours = String(local.getHours()).padStart(2, '0');
  const minutes = String(local.getMinutes()).padStart(2, '0');
  const seconds = String(local.getSeconds()).padStart(2, '0');
  return `${prefix}_${year}-${month}-${day}_${hours}-${minutes}-${seconds}_${crypto.randomBytes(6).toString('hex')}`;
}

function createBackupService(store, options = {}) {
  const replicaDir = options.replicaDir ?? process.env.BACKUP_REPLICA_DIR ?? '';
  const runtimeStatus = {
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    replicaLastSuccessAt: null, replicaLastError: null, lastVerificationAt: null
  };

  async function publishSnapshot(root, name, document) {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const pending = await fs.mkdtemp(path.join(root, '.pending-'));
    try {
      await atomicWriteJson(path.join(pending, 'backup.json'), document);
      inspectBackupDocument(JSON.parse(await fs.readFile(path.join(pending, 'backup.json'), 'utf8')));
      await fs.rename(pending, path.join(root, name));
    } catch (error) { await fs.rm(pending, { recursive: true, force: true }); throw error; }
  }

  async function verifyDocument(document) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-restore-drill-'));
    const { createSqliteStore } = require('./sqliteStore');
    const temporaryStore = createSqliteStore({ dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups') });
    try {
      await temporaryStore.ensureBootstrapFiles();
      const restored = await createBackupService(temporaryStore, { replicaDir: '' }).restorePayload(document);
      runtimeStatus.lastVerificationAt = new Date().toISOString();
      return { verified: true, verifiedAt: runtimeStatus.lastVerificationAt, summary: restored.summary };
    } finally {
      if (temporaryStore.db) temporaryStore.db.close();
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  const metadataCache = new Map();
  const backupKind = name => name.startsWith('before_migration_') ? 'database' : name.startsWith('before_json_import_') ? 'json-migration' : name.startsWith('before_restore_') ? 'recovery' : 'backup';

  async function readBackupPayload(backupPath) {
    const file = await resolveBackupFile(backupPath);
    const folder = path.dirname(file);
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (backupKind(path.basename(folder)) === 'json-migration') {
      const read = async name => {
        try { const value = JSON.parse(await fs.readFile(path.join(folder, name), 'utf8')); return value?.schemaVersion && Object.hasOwn(value, 'data') ? value.data : value; }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      };
      const schedules = await read('schedules.json'), settings = await read('settings.json');
      if (schedules === null && settings === null) throw new Error('迁移快照缺少原始文件');
      return { schedules: schedules || [], settings: settings || {} };
    }
    if (backupKind(path.basename(folder)) !== 'database') throw new Error('备份文件缺失');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-database-snapshot-'));
    const { createSqliteStore } = require('./sqliteStore');
    let temporary;
    try {
      await fs.mkdir(path.join(root, 'data'));
      await fs.copyFile(path.join(folder, 'app.db'), path.join(root, 'data', 'app.db'));
      temporary = createSqliteStore({ dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups') });
      await temporary.ensureBootstrapFiles();
      if (!temporary.databaseQuickCheck()) throw new Error('数据库快照校验失败');
      const document = createBackupDocument(temporary.createSnapshot(), { reason: 'converted-database-snapshot', createdAt: (await fs.stat(path.join(folder, 'app.db'))).mtime.toISOString() });
      document.sourceAppVersion = temporary.readVersion().version;
      return document;
    } finally { if (temporary?.db?.open) temporary.db.close(); await fs.rm(root, { recursive: true, force: true }); }
  }

  async function listBackups(prefix) {
    let entries;
    try { entries = await fs.readdir(store.backupDir, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const backups = await Promise.all(entries.filter(entry => entry.isDirectory()
      && (prefix ? entry.name.startsWith(prefix) : /^(backup_|before_restore_|before_migration_|before_json_import_)/.test(entry.name)))
      .map(async entry => {
        const name = entry.name, kind = backupKind(name), folder = path.join(store.backupDir, name);
        const item = { name, kind, path: `/backups/${name}/backup.json`, projectsCount: null, valid: false };
        try {
          const stats = await fs.stat(path.join(folder, kind === 'database' ? 'app.db' : kind === 'json-migration' ? 'schedules.json' : 'backup.json')).catch(async () => fs.stat(folder));
          Object.assign(item, { time: stats.mtime.toISOString(), date: stats.mtime.toISOString().slice(0, 10) });
          const identity = `${stats.mtimeMs}:${stats.size}`;
          if (metadataCache.get(name)?.identity === identity) return metadataCache.get(name).item;
          if (kind === 'database') {
            const Database = require('better-sqlite3');
            const db = new Database(path.join(folder, 'app.db'), { readonly: true, fileMustExist: true });
            try { item.projectsCount = db.prepare('SELECT COALESCE(SUM(json_array_length(data)), 0) AS count FROM schedules').get().count; }
            finally { db.close(); }
          } else item.projectsCount = inspectBackupDocument(await readBackupPayload(item.path)).summary.projectsCount;
          item.valid = true; metadataCache.set(name, { identity, item });
        } catch (error) { item.error = error.message; }
        return item;
      }));
    return backups.sort((a, b) => (b.time || '').localeCompare(a.time || '') || b.name.localeCompare(a.name));
  }

  async function createBackup() {
    runtimeStatus.lastAttemptAt = new Date().toISOString();
    try {
      await store.ensureBootstrapFiles();
      const snapshot = await store.createSnapshot();
      const dirName = createBackupFolderName();
      const document = createBackupDocument(snapshot, { reason: 'scheduled-or-manual' });
      await publishSnapshot(store.backupDir, dirName, document);
      let warning = null;
      if (replicaDir) {
        try {
          const replica = path.resolve(replicaDir);
          if ([store.backupDir, store.dataDir].some(root => replica === path.resolve(root) || replica.startsWith(path.resolve(root) + path.sep)
            || path.resolve(root).startsWith(replica + path.sep))) throw new Error('副本目录必须独立于主备份和业务数据目录');
          await publishSnapshot(replica, dirName, document);
          runtimeStatus.replicaLastSuccessAt = new Date().toISOString(); runtimeStatus.replicaLastError = null;
        } catch (error) {
          runtimeStatus.replicaLastError = error.message;
          warning = '本地备份成功，但独立副本失败，请管理员检查备份诊断';
          options.onWarning?.(warning);
        }
      }
      if (process.env.BACKUP_VERIFY_AFTER_CREATE === '1') await verifyDocument(document);
      await autoCleanupBackups(BACKUP_RETENTION_COUNT);

      runtimeStatus.lastSuccessAt = new Date().toISOString();
      runtimeStatus.lastFailureAt = null;
      runtimeStatus.lastError = null;
      return {
        backupPath: `/backups/${dirName}/backup.json`,
        warning,
        backups: await listBackups()
      };
    } catch (error) {
      runtimeStatus.lastFailureAt = new Date().toISOString();
      runtimeStatus.lastError = error.message;
      throw error;
    }
  }

  async function getStatus() {
    const backups = await listBackups();
    return {
      retentionCount: BACKUP_RETENTION_COUNT,
      backupCount: backups.filter(item => item.kind === 'backup' && item.valid).length,
      recoverySnapshotCount: backups.filter(item => item.kind !== 'backup').length,
      invalidBackupCount: backups.filter(item => !item.valid).length,
      historyPolicy: store.getHistoryPolicy(),
      replicaEnabled: Boolean(replicaDir),
      latestBackupAt: backups.find(item => item.kind === 'backup' && item.valid)?.time || null,
      ...runtimeStatus
    };
  }

  async function autoCleanupBackups(keepCount = 20) {
    try {
      // Invalid files and recovery/migration snapshots never displace healthy backups.
      const valid = (await listBackups('backup_')).filter(item => item.valid);
      for (const item of valid.slice(keepCount)) {
        await fs.rm(path.join(store.backupDir, item.name), { recursive: true, force: true }); metadataCache.delete(item.name);
      }
    } catch (error) { logger.error(error, '自动清理备份失败'); }
  }

  async function resolveBackupFile(backupPath) {
    const normalizedPath = String(backupPath || '').replace(/^\/api(?=\/backups\/)/, '');
    const match = /^\/?(?:backups\/)?([a-zA-Z0-9._-]+)\/backup\.json$/.exec(normalizedPath);
    if (!match || ['.', '..'].includes(match[1])) throw new Error('无效的备份路径');
    const backupRoot = await fs.realpath(store.backupDir);
    const folder = await fs.realpath(path.join(backupRoot, match[1]));
    if (!folder.startsWith(backupRoot + path.sep)) throw new Error('无效的备份路径');
    const backupFile = path.join(folder, 'backup.json');
    for (const name of ['backup.json', 'app.db', 'schedules.json', 'settings.json']) {
      const physical = await fs.realpath(path.join(folder, name)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (physical && !physical.startsWith(backupRoot + path.sep)) throw new Error('无效的备份路径');
    }
    return backupFile;
  }

  async function restoreBackup(backupPath) {
    await store.ensureBootstrapFiles();
    const rawBackup = await readBackupPayload(backupPath);
    return restorePayload(rawBackup, { source: backupPath });
  }

  async function inspectBackupPath(backupPath) {
    return inspectBackupDocument(await readBackupPayload(backupPath));
  }

  function exportBackupDocument(reason = 'download') {
    return createBackupDocument(store.createSnapshot(), { reason });
  }

  async function restorePayload(rawBackup, options = {}) {
    await store.ensureBootstrapFiles();
    const inspected = inspectBackupDocument(rawBackup);
    const { payload } = inspected;
    if (options.expectedEpoch && options.expectedEpoch !== store.getDataEpoch()) {
      throw Object.assign(new Error('预检后数据已恢复，请重新上传备份'), { status: 409 });
    }
    store.beginRestore();
    try {
      const current = store.createSnapshot();
      for (const omitted of inspected.omissions) {
        const [section, key] = omitted.split('.');
        if (current.settings[section] && Object.hasOwn(current.settings[section], key)) payload.settings[section][key] = current.settings[section][key];
      }
      if (inspected.historyOmitted) { payload.history = current.history; inspected.summary.historyCount = current.history.length; }

      // 先创建恢复前快照
      await publishSnapshot(store.backupDir, createBackupFolderName('before_restore'),
        createBackupDocument(store.createSnapshot(), { reason: 'before-restore' }));

      // 使用事务保证原子性：要么全部成功，要么全部回滚
      const db = store.db;
      const restoreTransaction = db.transaction(() => {
        store.writeSettings(payload.settings);
        store.writeSchedules(payload.schedules);
        store.replaceHistory(payload.history);
        store.writeVersion({
          version: APP_VERSION,
          createDate: APP_CREATE_DATE,
          buildDate: BUILD_DATE
        });

        const verified = store.createSnapshot();
        const actualProjects = verified.schedules.reduce((sum, schedule) => sum + schedule.projects.length, 0);
        if (verified.schedules.length !== inspected.summary.schedulesCount
          || actualProjects !== inspected.summary.projectsCount
          || verified.settings.projectTemplates.length !== inspected.summary.templatesCount
          || verified.history.length !== inspected.summary.historyCount) {
          throw new Error('恢复后数据校验失败');
        }
        if (!isDeepStrictEqual(verified.settings, payload.settings) || !isDeepStrictEqual(verified.schedules, payload.schedules)) {
          throw new Error('恢复后的排期或设置内容不一致');
        }
        const historyKeys = new Set(['id', 'ts', 'action', 'date', 'detail', 'before_json', 'after_json', 'category', 'ip', 'user_agent']);
        const historySignature = records => records.map(record => JSON.stringify([
          String(record.ts), String(record.action), record.date || null, record.detail || null,
          record.before_json || null, record.after_json || null, record.category || 'system', record.ip || null, record.user_agent || null,
          Object.fromEntries(Object.entries(record).filter(([key]) => !historyKeys.has(key)).sort(([a], [b]) => a.localeCompare(b)))
        ])).sort();
        if (!isDeepStrictEqual(historySignature(verified.history), historySignature(payload.history))) throw new Error('恢复后的历史内容不一致');
        store.rotateDataEpoch();
        store.protectRestoredHistory();
      });

      try {
        restoreTransaction();
      } catch (error) {
        // 事务会自动回滚
        throw new Error(`恢复备份失败: ${error.message}`);
      }

      return {
        ...inspected,
        source: options.source || 'uploaded-backup'
      };
    } finally { store.endRestore(); }
  }

  async function deleteBackup(backupPath) {
    const backupFile = await resolveBackupFile(backupPath);
    const targetDir = path.dirname(backupFile);

    // 确保要删除的是备份目录，防止误删
    const backupRoot = await fs.realpath(store.backupDir);
    if (!targetDir.startsWith(backupRoot + path.sep) || targetDir === backupRoot) {
      throw new Error('无效的备份路径');
    }

    await fs.rm(targetDir, { recursive: true, force: true });
  }

  return {
    createBackup,
    verifyDocument,
    exportBackupDocument,
    inspectBackupPath,
    listBackups,
    getStatus,
    resolveBackupFile,
    readBackupPayload,
    restoreBackup,
    restorePayload,
    deleteBackup
  };
}

module.exports = {
  createBackupFolderName,
  createBackupService,
  isSafeBackupSegment
};
