/**
 * 数据 schema 迁移框架
 * 
 * 支持版本化迁移，保证数据升级安全。
 * 每个迁移按顺序执行，失败时中断并报错。
 * 
 * 用法：
 *   const { migrate, needsMigration, runSqliteMigrations } = require('./migrator');
 *   const migrated = migrate(data);
 *   runSqliteMigrations(db);
 */

const logger = require('../logger');
const crypto = require('crypto');

const MIGRATIONS = [
  {
    version: 1,
    description: '初始版本',
    up: (data) => data
  },
  {
    version: 2,
    description: '结构化 schema，添加 schemaVersion 和 data 字段',
    up: (data) => data
  },
];

const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

const SQLITE_MIGRATIONS = [
  {
    version: 1,
    description: '创建 history 表 detail 列',
    up: (db) => {
      const cols = db.prepare("PRAGMA table_info(history)").all();
      if (!cols.some(c => c.name === 'detail')) {
        db.exec("ALTER TABLE history ADD COLUMN detail TEXT");
      }
    }
  },
  {
    version: 2,
    description: '创建 schema_migrations 追踪表',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          description TEXT,
          applied_at TEXT NOT NULL
        )
      `);
    }
  },
  {
    version: 3,
    description: 'history 表添加 category, ip, user_agent 列',
    up: (db) => {
      const cols = db.prepare("PRAGMA table_info(history)").all();
      if (!cols.some(c => c.name === 'category')) {
        db.exec("ALTER TABLE history ADD COLUMN category TEXT NOT NULL DEFAULT 'system'");
      }
      if (!cols.some(c => c.name === 'ip')) {
        db.exec("ALTER TABLE history ADD COLUMN ip TEXT");
      }
      if (!cols.some(c => c.name === 'user_agent')) {
        db.exec("ALTER TABLE history ADD COLUMN user_agent TEXT");
      }
    }
  },
  {
    version: 4,
    description: '为全部项目补充全局唯一稳定 ID',
    up: (db) => {
      const rows = db.prepare('SELECT date, data FROM schedules ORDER BY date').all();
      const update = db.prepare('UPDATE schedules SET data = ? WHERE date = ?');
      const usedIds = new Set();

      for (const row of rows) {
        let projects;
        try {
          projects = JSON.parse(row.data);
        } catch (error) {
          throw new Error(`${row.date} 的项目数据不是有效 JSON`);
        }
        if (!Array.isArray(projects)) throw new Error(`${row.date} 的项目数据不是数组`);

        let changed = false;
        projects.forEach((project) => {
          if (!project || typeof project !== 'object' || Array.isArray(project)) return;
          const originalId = project.id;
          let id = typeof project.id === 'string' ? project.id.trim() : '';
          if (!id || usedIds.has(id)) {
            do {
              id = `project_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
            } while (usedIds.has(id));
            project.id = id;
            changed = true;
          } else if (project.id !== id) {
            project.id = id;
            changed = true;
          }
          if (originalId !== undefined && originalId !== project.id) {
            const previous = project.legacyFields?.originalProjectIds;
            project.legacyFields = { ...project.legacyFields,
              originalProjectIds: [...new Set([...(Array.isArray(previous) ? previous : previous === undefined ? [] : [previous]), originalId])] };
          }
          usedIds.add(id);
        });
        if (changed) update.run(JSON.stringify(projects), row.date);
      }
    }
  },
  {
    version: 5,
    description: '保留历史记录中的扩展字段',
    up: (db) => {
      if (!db.prepare('PRAGMA table_info(history)').all().some(column => column.name === 'extra_json')) db.exec('ALTER TABLE history ADD COLUMN extra_json TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS history_ts_idx ON history(ts DESC)');
    }
  },
  {
    version: 6,
    description: '保护直接升级时已存在的操作历史',
    up: (db) => {
      const newest = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM history').get().id;
      const previous = Number(db.prepare("SELECT value FROM version WHERE key = 'protected_history_id'").get()?.value || 0);
      db.prepare("INSERT OR REPLACE INTO version (key, value) VALUES ('protected_history_id', ?)")
        .run(String(Math.max(newest, previous)));
    }
  },
  {
    version: 7,
    description: '保留日期级扩展字段',
    up: (db) => {
      if (!db.prepare('PRAGMA table_info(schedules)').all().some(column => column.name === 'extra_json')) {
        db.exec("ALTER TABLE schedules ADD COLUMN extra_json TEXT NOT NULL DEFAULT '{}'");
      }
    }
  },
];

/**
 * 执行 SQLite schema 迁移
 * @param {object} db - better-sqlite3 数据库实例
 */
function runSqliteMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      description TEXT,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map(r => r.version)
  );

  for (const migration of SQLITE_MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    logger.info(`SQLite 迁移 v${migration.version}: ${migration.description}`);
    try {
      db.transaction(() => {
        migration.up(db);
        db.prepare('INSERT OR IGNORE INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.description, new Date().toISOString());
      })();
    } catch (err) {
      logger.error(err, `SQLite 迁移 v${migration.version} 失败`);
      throw new Error(`SQLite 迁移失败 (v${migration.version}): ${err.message}`);
    }
  }
}

function getPendingSqliteMigrations(db) {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return [...SQLITE_MIGRATIONS];
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map(row => row.version));
  return SQLITE_MIGRATIONS.filter(migration => !applied.has(migration.version));
}

function getCurrentVersion(data) {
  if (!data || typeof data !== 'object') return 1;
  return Number(data.schemaVersion) || 1;
}

function migrate(data, targetVersion = LATEST_VERSION) {
  const currentVersion = getCurrentVersion(data);
  if (currentVersion >= targetVersion) return data;

  const pending = MIGRATIONS.filter(m => m.version > currentVersion && m.version <= targetVersion);
  if (pending.length === 0) return data;

  let migrated = data;
  for (const migration of pending) {
    logger.info(`数据迁移 v${migration.version}: ${migration.description}`);
    try {
      migrated = migration.up(migrated);
      if (migrated && typeof migrated === 'object') migrated.schemaVersion = migration.version;
    } catch (err) {
      logger.error(err, `数据迁移 v${migration.version} 失败`);
      throw new Error(`数据迁移失败 (v${migration.version}): ${err.message}`);
    }
  }
  return migrated;
}

function needsMigration(data) {
  return getCurrentVersion(data) < LATEST_VERSION;
}

module.exports = {
  MIGRATIONS,
  SQLITE_MIGRATIONS,
  LATEST_VERSION,
  getCurrentVersion,
  getPendingSqliteMigrations,
  migrate,
  needsMigration,
  runSqliteMigrations
};
