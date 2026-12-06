import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server/package.json'));
process.env.LOG_LEVEL ||= 'silent';
const { createApp } = require('./app');
const { inspectBackupDocument } = require('./services/backupFormat');
const Database = require('better-sqlite3');
const writeFixtures = process.argv.includes('--write-fixtures');
const tags = process.argv.slice(2).filter(arg => arg !== '--write-fixtures');
if (!tags.length) tags.push('v3.72', 'v3.80', 'v3.81', 'v3.82', 'v3.83', 'v3.84');
// These original release commits are ancestors of the active branch. Their old
// tags were never published; publishing them would execute obsolete release CI.
const historicalSources = {
  'v3.72': '1aa0a2726f73a670c5a39eb2813b15d917a1fbf5',
  'v3.80': '0bde785972e5ce853a66c9d802361be62265d33a'
};
const dataOnly = snapshot => ({ settings: snapshot.settings, schedules: snapshot.schedules, history: snapshot.history });

for (const tag of tags) {
  if (!/^v\d+\.\d{2}$/.test(tag)) throw new Error(`无效版本标签: ${tag}`);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-release-compat-'));
  const runtimes = [];
  try {
    const reference = historicalSources[tag] || tag;
    const archive = spawnSync('git', ['archive', reference], { cwd: root, maxBuffer: 30 * 1024 * 1024 });
    if (archive.status !== 0) throw new Error(`需要本地历史标签 ${tag}: ${archive.stderr}`);
    const extraction = spawnSync('tar', ['-x', '-C', temp], { input: archive.stdout });
    if (extraction.status !== 0) throw new Error(String(extraction.stderr));
    await fs.symlink(path.join(root, 'server/node_modules'), path.join(temp, 'server/node_modules'), 'dir');
    const oldRequire = createRequire(path.join(temp, 'server/package.json'));
    const old = oldRequire('./app').createApp({ dataDir: path.join(temp, 'old-data'), backupDir: path.join(temp, 'old-backups'), backupPassword: 'isolated-compatibility-test-password' });
    runtimes.push(old); await old.store.ensureBootstrapFiles();
    const settings = old.store.readSettings();
    old.store.writeSettings({ ...settings, commonDirectors: ['测试导演甲', '测试导演乙'],
      customRoleOptions: { makeup: ['测试化妆'] },
      roleCategories: [...settings.roleCategories, { key: 'makeup', label: '化妆', type: 'checkbox' }],
      projectTemplates: [{ id: 'fixture_template', name: '兼容模板', defaults: { type: '视频', director: '测试导演甲', customFields: { makeup: '测试化妆' }, legacyFields: { extension: { retained: true } } } }],
      access: { ...settings.access, shareEnabled: true, sharePath: 'canbox', shareToken: 'fixture-share-token' },
      webhook: { enabled: false, platform: 'custom', url: 'https://example.invalid/fixture', dailyTemplate: '测试模板\n第二行', weeklyTemplate: '' } });
    const workflow = { schemaVersion: 1, owner: '测试负责人', dueDate: '2026-12-10', nodes: [{ id: 'fixture_node', title: '历史制作节点', status: 'doing', extra: { preserved: [1, '测试'] } }], extension: { future: true } };
    old.store.writeSchedules([{ id: 'fixture_day', date: '2026-12-05', projects: [{ id: 'fixture_project', name: '兼容验收项目',
      director: '测试导演甲、测试导演乙', photographer: '测试摄影', production: '测试制片', location: '测试场地', type: '视频', status: '已确认',
      startTime: '23:00', endTime: '01:00', isAdvertiser: true, advertiserNo: 'fixture-001',
      platforms: ['微博', '抖音', 'B站', '小红书', '视频号'], orientations: ['横屏', '竖屏'],
      customFields: { makeup: '测试化妆', note: '保留自定义字段' },
      legacyFields: { opaque: { list: [1, true, null, '保留未知数据'], nested: { future: '完整保留' } } }, workflow }] }]);
    old.store.replaceHistory([{ id: 7, ts: '2026-12-05T04:00:00.000Z', action: '兼容测试操作', date: '2026-12-05', detail: '历史详情\n第二行',
      before_json: JSON.stringify({ old: '旧值' }), after_json: JSON.stringify({ new: '新值' }), category: 'schedule', ip: '127.0.0.1', user_agent: 'compat-fixture' }]);
    const original = dataOnly(old.store.createSnapshot());
    const document = old.backupService.exportBackupDocument('synthetic-compatibility-fixture');
    document.createdAt = '2026-12-05T04:00:00.000Z';
    old.stop();

    const upgradeData = path.join(temp, 'upgraded-data'); await fs.mkdir(upgradeData);
    const oldDb = new Database(path.join(temp, 'old-data/app.db'), { readonly: true });
    try { await oldDb.backup(path.join(upgradeData, 'app.db')); } finally { oldDb.close(); }
    const upgraded = createApp({ dataDir: upgradeData, backupDir: path.join(temp, 'upgrade-backups'), backupPassword: 'isolated-compatibility-test-password' });
    runtimes.push(upgraded); await upgraded.store.ensureBootstrapFiles();
    assert.deepStrictEqual(dataOnly(upgraded.store.createSnapshot()), original, `${tag} 已有数据库内容变化`);

    const restored = createApp({ dataDir: path.join(temp, 'restored-data'), backupDir: path.join(temp, 'restore-backups'), backupPassword: 'isolated-compatibility-test-password' });
    runtimes.push(restored); await restored.store.ensureBootstrapFiles(); await restored.backupService.restorePayload(document);
    assert.deepStrictEqual(dataOnly(restored.store.createSnapshot()), inspectBackupDocument(document).payload, `${tag} 备份恢复内容不一致`);
    const current = restored.backupService.exportBackupDocument('current-roundtrip');
    await restored.backupService.restorePayload(current);
    assert.deepStrictEqual(dataOnly(restored.store.createSnapshot()), current.data);
    if (writeFixtures) {
      const dir = path.join(root, 'server/test/fixtures'); await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${tag}-backup.json`), JSON.stringify(document, null, 2) + '\n');
    }
    console.log(JSON.stringify({ sourceVersion: tag, populatedDatabaseUnchanged: true, oldBackupRestored: true, currentBackupRoundtrip: true, summary: document.manifest }));
  } finally {
    for (const runtime of runtimes.reverse()) runtime.stop();
    await fs.rm(temp, { recursive: true, force: true });
  }
}
