#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${1:?请提供待验证镜像}"
PLATFORM="${SMOKE_PLATFORM:-linux/arm64}"
MOUNTS=(--mount "type=bind,src=$ROOT_DIR/server/test/fixtures,dst=/compat-fixtures,readonly")
if [[ -n "${LEGACY_BACKUP_DIR:-}" ]]; then MOUNTS+=(--mount "type=bind,src=$LEGACY_BACKUP_DIR,dst=/compat-legacy,readonly"); fi
docker run --rm -i --platform "$PLATFORM" --entrypoint node "${MOUNTS[@]}" -e LOG_LEVEL=silent "$IMAGE" <<'NODE'
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createApp } = require('./app');
async function collect(root) {
  const result = [];
  for (const item of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    const name = path.join(root, item.name);
    if (item.isDirectory()) result.push(...await collect(name));
    else if ((root.startsWith('/compat-fixtures') && item.name.endsWith('.json')) || item.name === 'backup.json') result.push(name);
  }
  return result;
}
async function verifyExistingDatabase() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'image-existing-db-'));
  const dataDir = path.join(root, 'data'), backupDir = path.join(root, 'backups');
  const backupPassword = 'isolated-image-compat-password';
  const runtime = createApp({ dataDir, backupDir, backupPassword, backupReplicaDir: '' });
  let child, exited;
  try {
    await runtime.store.ensureBootstrapFiles();
    await runtime.backupService.restorePayload({
      settings: { projectTemplates: [{ id: 'legacy-template', name: '历史模板', defaults: { name: '历史默认名称' } }] },
      schedules: [{ id: 'legacy-date', date: '2026-12-01', projects: [{ id: 'legacy-project', name: '已有项目' }] }],
      history: [{ id: 9, ts: '2020-01-01T00:00:00.000Z', action: '已有历史', detail: '历史内容' }]
    });
    const original = runtime.backupService.exportBackupDocument().data;
    // Model a pre-3.86 database with no historical protection marker.
    runtime.store.db.exec("DELETE FROM schema_migrations WHERE version >= 6; DELETE FROM version WHERE key = 'protected_history_id'");
    runtime.stop();
    child = spawn(process.execPath, ['server.js'], {
      env: { ...process.env, DATA_DIR: dataDir, BACKUP_DIR: backupDir, BACKUP_PASSWORD: backupPassword,
        PORT: '0', LOG_LEVEL: 'info', HISTORY_RETENTION_DAYS: '90' },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    exited = once(child, 'close');
    const port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('镜像内启动旧库超时')), 20000);
      let output = '';
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/服务器运行在端口 (\d+)/);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
      child.once('close', code => { clearTimeout(timeout); reject(new Error(`镜像内旧库启动失败 (${code}): ${output}`)); });
    });
    const response = await fetch(`http://127.0.0.1:${port}/api/backups/export`, {
      headers: { 'x-admin-password': backupPassword }, signal: AbortSignal.timeout(8000)
    });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.deepStrictEqual(data.settings, original.settings);
    assert.deepStrictEqual(data.schedules, original.schedules);
    assert.deepStrictEqual(data.history.filter(item => item.id === 9), original.history);
    assert.equal(data.history.filter(item => item.action === '启动').length, 1);
    console.log(JSON.stringify({ existingDatabase: 'real startup', originalHistoryRetained: true, projectsRetained: true }));
  } finally {
    if (child?.exitCode === null) child.kill('SIGTERM');
    if (exited) await exited;
    runtime.stop();
    await fs.rm(root, { recursive: true, force: true });
  }
}
(async () => {
  await verifyExistingDatabase();
  const sources = [...await collect('/compat-fixtures'), ...await collect('/compat-legacy')];
  const backups = await Promise.all(sources.map(async source => JSON.parse(await fs.readFile(source, 'utf8'))));
  backups.push({ settings: { extension: { retained: true }, commonDirectors: Array.from({ length: 251 }, (_, i) => '人'+i) },
    schedules: [{ date: '2026-12-01', projects: Array.from({ length: 501 }, (_, i) => ({ id: 'p'+i, name: '长名称'.repeat(50)+i, legacyFields: { opaque: [i] } })) }],
    history: [{ id: 4, ts: '2020-01-01T00:00:00Z', action: '旧扩展历史', extension: { retained: ['完整'] } }] });
  for (const [index, backup] of backups.entries()) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'image-compat-'));
    const runtime = createApp({ dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups'), backupPassword: 'isolated-image-compat-password', backupReplicaDir: '' });
    try {
      await runtime.store.ensureBootstrapFiles(); const restored = await runtime.backupService.restorePayload(backup);
      const exported = runtime.backupService.exportBackupDocument(); await runtime.backupService.restorePayload(exported);
      assert.deepStrictEqual(runtime.backupService.exportBackupDocument().data, exported.data);
      if (index === backups.length - 1) { assert.equal(exported.data.schedules[0].projects.length, 501); assert.equal(exported.data.history[0].extension.retained[0], '完整'); }
      console.log(JSON.stringify({ sourceVersion: restored.sourceAppVersion, projects: restored.summary.projectsCount, completeRoundtrip: true }));
    } finally { runtime.stop(); await fs.rm(root, { recursive: true, force: true }); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
NODE
