#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${1:?请提供待验证镜像}"
PLATFORM="${SMOKE_PLATFORM:-linux/arm64}"
MOUNTS=(--mount "type=bind,src=$ROOT_DIR/server/test/fixtures,dst=/compat-fixtures,readonly")
if [[ -n "${LEGACY_BACKUP_DIR:-}" ]]; then MOUNTS+=(--mount "type=bind,src=$LEGACY_BACKUP_DIR,dst=/compat-legacy,readonly"); fi
docker run --rm -i --platform "$PLATFORM" --entrypoint node "${MOUNTS[@]}" -e LOG_LEVEL=silent "$IMAGE" <<'NODE'
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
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
(async () => {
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
