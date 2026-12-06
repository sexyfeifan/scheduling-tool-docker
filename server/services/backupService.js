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

  async function listBackups(prefix = 'backup_') {
    try {
      await fs.access(store.backupDir);
    } catch (error) {
      return [];
    }

    const backupFiles = await fs.readdir(store.backupDir);
    const backups = await Promise.all(
      backupFiles
        .filter((file) => file.startsWith(prefix))
        .sort()
        .reverse()
        .map(async (file) => {
          const filePath = path.join(store.backupDir, file, 'backup.json');
          const stats = await fs.stat(path.join(store.backupDir, file));
          let projectsCount = 0;

          try {
            const inspected = inspectBackupDocument(JSON.parse(await fs.readFile(filePath, 'utf8')));
            projectsCount = inspected.summary.projectsCount;
          } catch (error) {
            projectsCount = 0;
          }

          return {
            name: file,
            date: stats.mtime.toISOString().split('T')[0],
            time: stats.mtime.toISOString(),
            path: `/backups/${file}/backup.json`,
            projectsCount
          };
        })
    );

    return backups;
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
        backups: (await listBackups()).slice(0, BACKUP_RETENTION_COUNT)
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
      backupCount: backups.length,
      replicaEnabled: Boolean(replicaDir),
      latestBackupAt: backups[0] ? backups[0].time : null,
      ...runtimeStatus
    };
  }

  async function autoCleanupBackups(keepCount = 20) {
    try {
      const entries = await fs.readdir(store.backupDir, { withFileTypes: true });
      const dirs = entries
        .filter(e => e.isDirectory() && e.name.startsWith('backup_'))
        .map(e => e.name)
        .sort()
        .reverse();

      if (dirs.length <= keepCount) return;

      const toDelete = dirs.slice(keepCount);
      for (const dir of toDelete) {
        await fs.rm(path.join(store.backupDir, dir), { recursive: true, force: true });
      }
    } catch (err) {
      logger.error(err, '自动清理备份失败');
    }
  }

  async function resolveBackupFile(backupPath) {
    const normalizedPath = String(backupPath || '').replace(/^\/+/, '');
    const relativeToBackups = normalizedPath.replace(/^backups[\\/]/, '');
    const backupFile = path.resolve(store.backupDir, relativeToBackups);
    const backupRoot = path.resolve(store.backupDir);

    if (!backupFile.startsWith(backupRoot + path.sep)) {
      throw new Error('无效的备份路径');
    }

    const parsedPath = path.parse(backupFile);
    if (!isSafeBackupSegment(path.basename(parsedPath.dir)) || parsedPath.base !== 'backup.json') {
      throw new Error('无效的备份路径');
    }

    return backupFile;
  }

  async function restoreBackup(backupPath) {
    await store.ensureBootstrapFiles();
    const backupFile = await resolveBackupFile(backupPath);
    const rawBackup = JSON.parse(await fs.readFile(backupFile, 'utf8'));
    return restorePayload(rawBackup, { source: backupPath });
  }

  async function inspectBackupPath(backupPath) {
    const backupFile = await resolveBackupFile(backupPath);
    return inspectBackupDocument(JSON.parse(await fs.readFile(backupFile, 'utf8')));
  }

  function exportBackupDocument(reason = 'download') {
    return createBackupDocument(store.createSnapshot(), { reason });
  }

  async function restorePayload(rawBackup, options = {}) {
    await store.ensureBootstrapFiles();
    const inspected = inspectBackupDocument(rawBackup);
    const { payload } = inspected;
    store.beginRestore();
    try {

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
        const historySignature = records => records.map(record => JSON.stringify([
          String(record.ts), String(record.action), record.date || null, record.detail || null,
          record.before_json || null, record.after_json || null, record.category || 'system', record.ip || null, record.user_agent || null
        ])).sort();
        if (!isDeepStrictEqual(historySignature(verified.history), historySignature(payload.history))) throw new Error('恢复后的历史内容不一致');
        store.rotateDataEpoch();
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
    const backupRoot = path.resolve(store.backupDir);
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
