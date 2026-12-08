import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server/package.json'));
process.env.LOG_LEVEL ||= 'silent';
const { createApp } = require('./app');
const { inspectBackupDocument } = require('./services/backupFormat');
const Database = require('better-sqlite3');
const { productVersion } = require('../version.json');
const writeFixtures = process.argv.includes('--write-fixtures');
const tags = process.argv.slice(2).filter(arg => arg !== '--write-fixtures');
if (!tags.length) tags.push(...['3.72', '3.80', '3.81', '3.82', '3.83', '3.84', '3.85', '3.86', '3.87', '3.88', '3.89', '3.90']
  .filter(version => Number(version) < Number(productVersion)).map(version => `v${version}`));
// These original release commits are ancestors of the active branch. Their old
// tags were never published; publishing them would execute obsolete release CI.
const historicalSources = {
  'v3.72': '1aa0a2726f73a670c5a39eb2813b15d917a1fbf5',
  'v3.80': '0bde785972e5ce853a66c9d802361be62265d33a'
};
const dataOnly = snapshot => ({ settings: snapshot.settings, schedules: snapshot.schedules, history: snapshot.history });

async function startAndReadDatabase(dataDir, backupDir, { verifyPassword }) {
  const password = 'isolated-compatibility-test-password';
  const child = spawn(process.execPath, [path.join(root, 'server', 'server.js')], {
    env: { ...process.env, DATA_DIR: dataDir, BACKUP_DIR: backupDir, BACKUP_REPLICA_DIR: '', WORKSPACE_PASSWORD: '',
      LOG_LEVEL: 'info', PORT: '0', BACKUP_PASSWORD: password, HISTORY_RETENTION_DAYS: '90', HISTORY_DAILY_LIMIT: '200' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = once(child, 'close');
  let output = '';
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`启动验收超时：${output}`)), 15000);
      child.once('close', code => { clearTimeout(timer); reject(new Error(`服务提前退出 (${code})：${output}`)); });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.stderr.on('data', chunk => { output += chunk; });
      child.stdout.on('data', chunk => {
        output += chunk;
        const portMatch = output.match(/服务器运行在端口 (\d+)/);
        if (portMatch) { clearTimeout(timer); resolve(portMatch[1]); }
      });
    });
    const base = `http://127.0.0.1:${port}/api`;
    const ready = await fetch(`${base}/ready`, { signal: AbortSignal.timeout(5000) });
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).version, productVersion);
    if (verifyPassword) {
      const response = await fetch(`${base}/verify-password`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password }), signal: AbortSignal.timeout(5000) });
      assert.equal((await response.json()).valid, true);
    }
    const exported = await fetch(`${base}/backups/export`, {
      headers: { 'x-admin-password': password }, signal: AbortSignal.timeout(5000)
    });
    assert.equal(exported.status, 200);
    return (await exported.json()).data;
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await exited;
  }
}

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
    old.store.protectHistoryOnReleaseStartup?.();
    const settings = old.store.readSettings();
    old.store.writeSettings({ ...settings, commonDirectors: ['测试导演甲', '测试导演乙'],
      customRoleOptions: { makeup: ['测试化妆'] },
      roleCategories: [...settings.roleCategories, { key: 'makeup', label: '化妆', type: 'checkbox' }],
      projectTemplates: [{ id: 'fixture_template', name: '兼容模板', defaults: { type: '视频', director: '测试导演甲', customFields: { makeup: '测试化妆' }, legacyFields: { extension: { retained: true } } } }],
      access: { ...settings.access, shareEnabled: true, sharePath: 'canbox', shareToken: 'fixture-share-token' },
      webhook: { enabled: false, platform: 'custom', url: 'https://example.invalid/fixture', dailyTemplate: '测试模板\n第二行', weeklyTemplate: '' } });
    const workflow = { schemaVersion: 1, owner: '测试负责人', dueDate: '2026-12-10', nodes: [{ id: 'fixture_node', title: '历史制作节点', status: 'doing', extra: { preserved: [1, '测试'] } }], extension: { future: true } };
    const dateExtension = { dayNote: { title: '原有排期备注', customDetails: ['保留', { retained: true }] } };
    const supportsDateExtension = Number(tag.slice(1)) >= 3.88;
    old.store.writeSchedules([{ id: 'fixture_day', date: '2026-12-05', ...(supportsDateExtension ? dateExtension : {}),
      projects: [{ id: 'fixture_project', name: '兼容验收项目',
      director: '测试导演甲、测试导演乙', photographer: '测试摄影', production: '测试制片', location: '测试场地', type: '视频', status: '已确认',
      startTime: '23:00', endTime: '01:00', isAdvertiser: true, advertiserNo: 'fixture-001',
      platforms: ['微博', '抖音', 'B站', '小红书', '视频号'], orientations: ['横屏', '竖屏'],
      customFields: { makeup: '测试化妆', note: '保留自定义字段' },
      legacyFields: { opaque: { list: [1, true, null, '保留未知数据'], nested: { future: '完整保留' } } }, workflow }] }]);
    old.store.replaceHistory([{ id: 7, ts: '2020-12-05T04:00:00.000Z', action: '兼容测试操作', date: '2026-12-05', detail: '历史详情\n第二行',
      before_json: JSON.stringify({ old: '旧值' }), after_json: JSON.stringify({ new: '新值' }), category: 'schedule', ip: '127.0.0.1', user_agent: 'compat-fixture' }]);
    const original = dataOnly(old.store.createSnapshot());
    const document = old.backupService.exportBackupDocument('synthetic-compatibility-fixture');
    assert.equal(document.sourceAppVersion, tag.slice(1), `${tag} 源码导出的备份版本不匹配`);
    if (supportsDateExtension) {
      assert.deepStrictEqual(original.schedules[0].dayNote, dateExtension.dayNote);
      assert.deepStrictEqual(inspectBackupDocument(document).payload, original, `${tag} 备份预检改变了原数据`);
    }
    document.createdAt = '2026-12-05T04:00:00.000Z';
    old.stop();

    const upgradeData = path.join(temp, 'upgraded-data'); await fs.mkdir(upgradeData);
    const oldDb = new Database(path.join(temp, 'old-data/app.db'), { readonly: true });
    try { await oldDb.backup(path.join(upgradeData, 'app.db')); } finally { oldDb.close(); }
    for (const verifyPassword of [true, false]) {
      const upgraded = await startAndReadDatabase(upgradeData, path.join(temp, 'upgrade-backups'), { verifyPassword });
      assert.deepStrictEqual(upgraded.settings, original.settings, `${tag} 已有设置变化`);
      assert.deepStrictEqual(upgraded.schedules, original.schedules, `${tag} 已有排期变化`);
      assert.deepStrictEqual(upgraded.history.filter(record => record.id <= 7), original.history, `${tag} 已有历史变化`);
      if (verifyPassword) assert.equal(upgraded.history.filter(record => record.id > 7 && record.action === '密码验证').length, 1);
      assert.equal(upgraded.history.filter(record => record.action === '启动').length, verifyPassword ? 1 : 2);
    }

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
