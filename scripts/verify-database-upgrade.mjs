import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.LOG_LEVEL ||= 'silent';
const Database = require('../server/node_modules/better-sqlite3');
const { createApp } = require('../server/app');

const sourcePath = path.resolve(process.argv[2] || 'data/app.db');
const sourceStats = await fs.stat(sourcePath);
if (!sourceStats.isFile()) throw new Error(`数据库文件不存在: ${sourcePath}`);

const upgradeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-db-upgrade-'));
const restoreRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-db-restore-'));
const copiedDbPath = path.join(upgradeRoot, 'data', 'app.db');
await fs.mkdir(path.dirname(copiedDbPath), { recursive: true });

const sourceDb = new Database(sourcePath, { readonly: true, fileMustExist: true });
try {
  await sourceDb.backup(copiedDbPath);
} finally {
  sourceDb.close();
}

const upgraded = createApp({
  backupPassword: 'database-upgrade-verification-password',
  dataDir: path.join(upgradeRoot, 'data'),
  backupDir: path.join(upgradeRoot, 'backups')
});
const restored = createApp({
  backupPassword: 'database-restore-verification-password',
  dataDir: path.join(restoreRoot, 'data'),
  backupDir: path.join(restoreRoot, 'backups')
});

try {
  await upgraded.store.ensureBootstrapFiles();
  const upgradedDiagnostics = await upgraded.store.getDiagnostics();
  if (!upgradedDiagnostics.readiness.ready || upgradedDiagnostics.database.quickCheck !== 'ok') {
    throw new Error('升级后的数据库未通过就绪或一致性检查');
  }

  const backupDocument = upgraded.backupService.exportBackupDocument('database-upgrade-verification');
  await restored.store.ensureBootstrapFiles();
  await restored.backupService.restorePayload(backupDocument, { source: sourcePath });

  const upgradedSnapshot = upgraded.store.createSnapshot();
  const restoredSnapshot = restored.store.createSnapshot();
  if (JSON.stringify(upgradedSnapshot.settings) !== JSON.stringify(restoredSnapshot.settings)
    || JSON.stringify(upgradedSnapshot.schedules) !== JSON.stringify(restoredSnapshot.schedules)
    || JSON.stringify(upgradedSnapshot.history) !== JSON.stringify(restoredSnapshot.history)) {
    throw new Error('数据库升级后导出再恢复的完整内容不一致');
  }

  console.log(JSON.stringify({
    sourcePath,
    sourceSizeBytes: sourceStats.size,
    quickCheck: upgradedDiagnostics.database.quickCheck,
    schemaVersion: upgradedDiagnostics.database.schemaVersion,
    migrations: upgradedDiagnostics.database.migrations.map(item => item.version),
    data: upgradedDiagnostics.data,
    backupManifest: backupDocument.manifest
  }));
  console.log('数据库副本升级与完整恢复验证通过');
} finally {
  upgraded.stop();
  restored.stop();
  await fs.rm(upgradeRoot, { recursive: true, force: true });
  await fs.rm(restoreRoot, { recursive: true, force: true });
}
