import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
process.env.LOG_LEVEL ||= 'silent';
const { createApp } = require('../server/app');
const { inspectBackupDocument } = require('../server/services/backupFormat');

async function collectBackupFiles(target) {
  const absolute = path.resolve(target);
  const stats = await fs.stat(absolute);
  if (stats.isFile()) return path.basename(absolute) === 'backup.json' ? [absolute] : [];

  const files = [];
  const entries = await fs.readdir(absolute, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(absolute, entry.name);
    if (entry.isDirectory()) files.push(...await collectBackupFiles(entryPath));
    else if (entry.isFile() && entry.name === 'backup.json') files.push(entryPath);
  }
  return files;
}

async function verifyBackup(filePath) {
  const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
  const inspected = inspectBackupDocument(raw);
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-backup-check-'));
  const runtime = createApp({
    backupPassword: 'backup-verification-password',
    dataDir: path.join(tempRoot, 'data'),
    backupDir: path.join(tempRoot, 'backups')
  });

  try {
    await runtime.store.ensureBootstrapFiles();
    const restored = await runtime.backupService.restorePayload(raw, { source: filePath });
    const snapshot = runtime.store.createSnapshot();
    const actual = {
      schedulesCount: snapshot.schedules.length,
      projectsCount: snapshot.schedules.reduce((sum, schedule) => sum + schedule.projects.length, 0),
      templatesCount: snapshot.settings.projectTemplates.length,
      historyCount: snapshot.history.length
    };
    if (JSON.stringify(actual) !== JSON.stringify(restored.summary)) {
      throw new Error(`恢复计数不一致: expected=${JSON.stringify(restored.summary)} actual=${JSON.stringify(actual)}`);
    }
    if (JSON.stringify(snapshot.settings) !== JSON.stringify(restored.payload.settings)
      || JSON.stringify(snapshot.schedules) !== JSON.stringify(restored.payload.schedules)) {
      throw new Error('恢复后的设置或排期内容与规范化备份不一致');
    }
    for (const expectedRecord of restored.payload.history) {
      const actualRecord = snapshot.history.find(record => (
        record.ts === expectedRecord.ts && record.action === expectedRecord.action
      ));
      if (!actualRecord) throw new Error(`恢复后缺少历史记录: ${expectedRecord.action}`);
      for (const key of ['date', 'detail', 'before_json', 'after_json', 'category', 'ip', 'user_agent']) {
        if (expectedRecord[key] !== undefined && expectedRecord[key] !== actualRecord[key]) {
          throw new Error(`历史记录字段不一致: ${expectedRecord.action}.${key}`);
        }
      }
    }
    return {
      filePath,
      sourceAppVersion: inspected.sourceAppVersion,
      backupFormatVersion: inspected.backupFormatVersion,
      summary: actual,
      warnings: inspected.warnings
    };
  } finally {
    runtime.stop();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

const requestedTargets = process.argv.slice(2);
const targets = requestedTargets.length > 0
  ? requestedTargets
  : [path.join(root, 'backups'), path.join(root, '历史版本')];
const files = [];

for (const target of targets) {
  try {
    files.push(...await collectBackupFiles(target));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const uniqueFiles = [...new Set(files)].sort();
if (uniqueFiles.length === 0) {
  throw new Error('没有找到可验证的 backup.json；请传入备份文件或目录');
}

for (const filePath of uniqueFiles) {
  const result = await verifyBackup(filePath);
  console.log(JSON.stringify(result));
}

console.log(`备份恢复验证通过: ${uniqueFiles.length} 个文件`);
