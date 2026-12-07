import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import appModule from '../app.js';
const targets = [];
afterEach(async () => { for (const cleanup of targets.splice(0).reverse()) await cleanup(); });
async function context(options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-operations-'));
  const ctx = appModule.createApp({ ...options, dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups'), backupPassword: 'isolated-test-admin' });
  await ctx.store.ensureBootstrapFiles(); const server = http.createServer(ctx.app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  targets.push(async () => { ctx.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); ctx.stop(); await fs.rm(root, { recursive: true, force: true }); });
  return { ...ctx, root, server };
}

it('reads bounded dates from SQLite without parsing unrelated historical rows', async () => {
  const ctx = await context();
  ctx.store.writeSchedules(Array.from({ length: 1000 }, (_, index) => ({ date: new Date(Date.UTC(2023, 0, 1 + index)).toISOString().slice(0, 10), projects: Array.from({ length: 10 }, (_, project) => ({ id: `p${index}_${project}`, name: `历史${index}_${project}` })) })));
  ctx.store.db.prepare("UPDATE schedules SET data = 'invalid outside requested range' WHERE date = '2023-01-01'").run();
  const bounded = await request(ctx.server).get('/api/schedules?startDate=2024-01-01&endDate=2024-01-07').expect(200);
  expect(Object.keys(bounded.body)).toHaveLength(7); expect(Object.values(bounded.body).flat()).toHaveLength(70);
  const openEnded = await request(ctx.server).get('/api/schedules?startDate=2025-09-25').expect(200);
  expect(Object.keys(openEnded.body).every(date => date >= '2025-09-25')).toBe(true);
});

it('revalidates share snapshots cheaply but never returns 304 before checking sharing permissions', async () => {
  const ctx = await context(); ctx.store.writeSettings({ ...ctx.store.readSettings(), access: { shareEnabled: true, sharePath: 'canbox' } });
  const initial = await request(ctx.server).get('/api/share/bootstrap?path=canbox').expect(200);
  await request(ctx.server).get('/api/share/bootstrap?path=canbox').set('If-None-Match', initial.headers.etag).expect(304);
  ctx.store.writeScheduleDate('2026-12-01', 'day', [{ id: 'p', name: '新项目' }]);
  const changed = await request(ctx.server).get('/api/share/bootstrap?path=canbox').set('If-None-Match', initial.headers.etag).expect(200);
  expect(changed.headers.etag).not.toBe(initial.headers.etag);
  await ctx.backupService.restorePayload(ctx.backupService.exportBackupDocument());
  const restored = await request(ctx.server).get('/api/share/bootstrap?path=canbox').set('If-None-Match', changed.headers.etag).expect(200);
  expect(restored.headers.etag).not.toBe(changed.headers.etag);
  ctx.store.writeSettings({ ...ctx.store.readSettings(), access: { shareEnabled: false, sharePath: 'canbox' } });
  await request(ctx.server).get('/api/share/bootstrap?path=canbox').set('If-None-Match', restored.headers.etag).expect(404);
});

it('retains imported old history and opaque extensions after routine edits and repeated restoration', async () => {
  const ctx = await context({ historyDailyLimit: 2, historyRetentionDays: 1 });
  const history = [{ id: 70, ts: '2020-01-01T00:00:00Z', action: '旧历史', category: 'system', pluginPayload: { list: ['完整', 1, null] } }];
  await ctx.backupService.restorePayload({ settings: {}, schedules: [], history });
  for (let index = 0; index < 5; index++) ctx.store.appendHistory({ action: `新操作${index}` });
  expect(ctx.store.readAllHistory()).toHaveLength(3);
  expect(ctx.store.readAllHistory()[0]).toMatchObject(history[0]);
  const document = ctx.backupService.exportBackupDocument(); await ctx.backupService.restorePayload(document);
  expect(ctx.backupService.exportBackupDocument().data).toEqual(document.data);
});

it('allows explicitly disabling automatic history retention without removing historical records', async () => {
  const ctx = await context({ historyDailyLimit: 0, historyRetentionDays: 0 });
  ctx.store.replaceHistory([{ ts: '2020-01-01T00:00:00Z', action: '旧历史' }]);
  for (let index = 0; index < 5; index++) ctx.store.appendHistory({ action: `新操作${index}` });
  expect(ctx.store.readAllHistory()).toHaveLength(6);
});

it('distinguishes a partial legacy export and preserves omitted credentials, history and root extensions', async () => {
  const ctx = await context();
  ctx.store.writeSettings({ ...ctx.store.readSettings(), access: { shareEnabled: true, sharePath: 'canbox', shareToken: 'synthetic-token', editPasswordHash: 'synthetic-hash' }, webhook: { enabled: false, url: 'https://example.invalid/private-hook' } });
  ctx.store.replaceHistory([{ id: 12, ts: '2020-01-01T00:00:00Z', action: '旧操作', opaque: { kept: true } }]);
  const partial = (await request(ctx.server).get('/api/export/json').expect(200)).body;
  partial.externalAttachments = [{ name: '未知扩展附件', uri: 'opaque://retained' }];
  const restored = await ctx.backupService.restorePayload(partial);
  expect(restored.warnings.join(' ')).toContain('保留当前');
  expect(ctx.store.readSettings().access).toMatchObject({ shareToken: 'synthetic-token', editPasswordHash: 'synthetic-hash' });
  expect(ctx.store.readSettings().webhook.url).toBe('https://example.invalid/private-hook');
  expect(ctx.store.readAllHistory()[0]).toMatchObject({ id: 12, opaque: { kept: true } });
  expect(Object.values(ctx.store.readSettings().legacyBackupExtensions)[0].externalAttachments).toEqual(partial.externalAttachments);
});

it('lists recovery points and corrupt backups separately and never cleans them up as ordinary backups', async () => {
  const ctx = await context();
  const document = ctx.backupService.exportBackupDocument();
  const folders = Array.from({ length: 32 }, (_, index) => `backup_test_${String(index).padStart(3, '0')}`);
  for (let index = 0; index < folders.length; index++) {
    const folder = path.join(ctx.store.backupDir, folders[index]); await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, 'backup.json'), JSON.stringify(document));
    const stamp = new Date(Date.UTC(2020, 0, 1, 0, 0, index)); await fs.utimes(path.join(folder, 'backup.json'), stamp, stamp);
  }
  const bad = path.join(ctx.store.backupDir, 'backup_corrupt_new'); await fs.mkdir(bad); await fs.writeFile(path.join(bad, 'backup.json'), '{bad');
  await ctx.backupService.restorePayload(document);
  const created = await ctx.backupService.createBackup();
  expect(created.backups.length).toBeGreaterThan(30);
  const list = await ctx.backupService.listBackups();
  expect(list.filter(item => item.kind === 'backup' && item.valid)).toHaveLength(30);
  expect(list.find(item => item.name === 'backup_corrupt_new')).toMatchObject({ valid: false, projectsCount: null });
  expect(list.some(item => item.kind === 'recovery' && item.valid)).toBe(true);
  await expect(fs.access(path.join(ctx.store.backupDir, folders[0]))).rejects.toThrow();
  await expect(fs.access(bad)).resolves.toBeUndefined();
  const removed = await request(ctx.server).delete('/api/backups').set('x-admin-password', 'isolated-test-admin').send({ backupPath: '/backups/backup_corrupt_new/backup.json' }).expect(200);
  expect(removed.body.backups).toHaveLength(31);
  expect(removed.body.backups.some(item => item.kind === 'recovery')).toBe(true);
});

it('previews and restores a database snapshot from an isolated copy while preserving its original bytes', async () => {
  const ctx = await context();
  ctx.store.writeSchedules([{ date: '2026-12-01', projects: [{ id: 'snapshot-project', name: '数据库快照项目', legacyFields: { opaque: ['完整'] } }] }]);
  const folder = path.join(ctx.store.backupDir, 'before_migration_review'); await fs.mkdir(folder);
  const file = path.join(folder, 'app.db'); await ctx.store.db.backup(file);
  const hash = async () => crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex'); const originalHash = await hash();
  ctx.store.writeSchedules([]);
  expect((await ctx.backupService.listBackups()).find(item => item.kind === 'database')).toMatchObject({ valid: true, projectsCount: 1 });
  const preview = await request(ctx.server).post('/api/backups/inspect').set('x-admin-password', 'isolated-test-admin').send({ backupPath: '/backups/before_migration_review/backup.json' }).expect(200);
  expect(preview.body.summary.projectsCount).toBe(1);
  await ctx.backupService.restoreBackup('/backups/before_migration_review/backup.json');
  expect(ctx.store.readSchedules()[0].projects[0].legacyFields.opaque).toEqual(['完整']);
  expect(await hash()).toBe(originalHash);
});

it('reads JSON migration originals and blocks backup symlinks escaping the backup directory', async () => {
  const ctx = await context();
  const folder = path.join(ctx.store.backupDir, 'before_json_import_review'); await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'schedules.json'), JSON.stringify({ schemaVersion: 2, data: { '2026-12-01': [{ name: 'JSON 原件' }] } }));
  await fs.writeFile(path.join(folder, 'settings.json'), JSON.stringify({ schemaVersion: 2, data: { extension: ['完整'] } }));
  await ctx.backupService.restoreBackup('/backups/before_json_import_review/backup.json');
  expect(ctx.store.readSchedules()[0].projects[0].name).toBe('JSON 原件'); expect(ctx.store.readSettings().extension).toEqual(['完整']);
  const outside = path.join(ctx.root, 'outside'); await fs.mkdir(outside); await fs.writeFile(path.join(outside, 'backup.json'), '{}');
  await fs.symlink(outside, path.join(ctx.store.backupDir, 'backup_external'));
  await expect(ctx.backupService.readBackupPayload('/backups/backup_external/backup.json')).rejects.toThrow('无效');
});

it('counts failed administrator password attempts without locking out repeated successful verification', async () => {
  const ctx = await context();
  for (let index = 0; index < 8; index++) {
    const response = await request(ctx.server).post('/api/verify-password').send({ password: 'isolated-test-admin' }).expect(200);
    expect(response.body.valid).toBe(true);
  }
  for (let index = 0; index < 5; index++) {
    const response = await request(ctx.server).post('/api/verify-password').send({ password: 'wrong-password' }).expect(200);
    expect(response.body.valid).toBe(false);
  }
  await request(ctx.server).post('/api/verify-password').send({ password: 'wrong-password' }).expect(429);
});

it('roundtrips unknown date fields through a restore and edits without rewriting other dates', async () => {
  const ctx = await context();
  const annotation = { owner: '旧项目插件', nested: ['中文', null, { priority: 4 }] };
  await ctx.backupService.restorePayload({ settings: {}, schedules: [
    { id: 'custom-date', date: '2026-12-01', projects: [{ id: 'p1', name: '甲' }], dayNote: annotation },
    { id: 'normal-date', date: '2026-12-02', projects: [{ id: 'p2', name: '乙' }], futureNumber: 0, published: false }
  ] });
  const previous = ctx.store.readScheduleByDate('2026-12-02');
  await request(ctx.server).patch('/api/schedules/projects/p2').send({
    sourceDate: previous.date, date: previous.date, project: { ...previous.projects[0], name: '新版乙' },
    expectedProject: previous.projects[0]
  }).expect(200);
  await request(ctx.server).post('/api/schedules/projects').send({
    date: '2026-12-01', project: { name: '追加项目' }
  }).expect(200);
  await request(ctx.server).post('/api/schedules/dates').send({ changes: [{
    date: previous.date,
    expectedProjects: ctx.store.readScheduleByDate(previous.date).projects,
    projects: previous.projects
  }] }).expect(200);
  const backup = ctx.backupService.exportBackupDocument();
  expect(backup.data.schedules[0]).toMatchObject({ id: 'custom-date', dayNote: annotation });
  expect(backup.data.schedules[0].projects).toHaveLength(2);
  expect(backup.data.schedules[1]).toMatchObject({ id: 'normal-date', futureNumber: 0, published: false, projects: previous.projects });
  await ctx.backupService.restorePayload(backup);
  expect(ctx.backupService.exportBackupDocument().data).toEqual(backup.data);
});

it('retains date metadata when cards leave and removes it on explicit date deletion', async () => {
  const ctx = await context();
  const api = request(ctx.server);
  const date = '2026-12-01';
  await ctx.backupService.restorePayload({ settings: {}, schedules: [
    { date, id: 'noted_day', dayNote: '属于原日期', projects: [{ id: 'p', name: '移动项目' }] }
  ] });
  await api.post('/api/schedules/batch').send({
    action: 'move', projectIds: ['p'], params: { targetDate: '2026-12-02', sourceDate: date }
  }).expect(200);
  expect(ctx.store.readScheduleByDate(date)).toEqual({ date, id: 'noted_day', projects: [], dayNote: '属于原日期' });
  await api.post('/api/schedules').send({ date, projects: [] }).expect(200);
  expect(ctx.store.readScheduleByDate(date)).toMatchObject({ id: 'noted_day', dayNote: '属于原日期' });
  await api.delete(`/api/schedules/${date}`).expect(200);
  expect(ctx.store.readScheduleByDate(date)).toBeNull();
});

it('finds older category matches before limiting history, including inferred records', async () => {
  const ctx = await context();
  ctx.store.replaceHistory([
    { id: 1, ts: '2026-11-01T00:00:00Z', action: '旧模板操作', date: '2026-11-01' },
    { id: 2, ts: '2026-11-02T00:00:00Z', action: '兼容设置', date: '2026-11-01' },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: 3 + i, ts: `2026-11-${i + 10}T00:00:00Z`, action: '读取', date: '2026-11-01', category: 'system'
    })),
    { id: 20, ts: '2026-11-30T00:00:00Z', action: '更新', date: '2026-11-01', category: 'settings' }
  ]);
  ctx.store.db.prepare("UPDATE history SET category = '' WHERE id = 1").run();
  for (const date of [undefined, '2026-11-01']) {
    const history = await request(ctx.server).get('/api/history').set('x-admin-password', 'isolated-test-admin')
      .query({ ...(date ? { date } : {}), category: 'settings', limit: 3 }).expect(200);
    expect(history.body.map(record => record.id)).toEqual([20, 2, 1]);
  }
});

const backupUploadBase = '/api/backups/uploads';
const MiB = 1024 * 1024;
const admin = { 'x-admin-password': 'isolated-test-admin' };
const chunkHeaders = { ...admin, 'Content-Type': 'application/octet-stream' };

async function stageFile(api, bytes) {
  const session = await api.post(backupUploadBase).set(admin).send({ size: bytes.length }).expect(201);
  const { uploadId, chunkBytes } = session.body;
  for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
    const chunk = bytes.subarray(offset, offset + chunkBytes);
    const response = await api.put(`${backupUploadBase}/${uploadId}?offset=${offset}`).set(chunkHeaders).send(chunk).expect(200);
    expect(response.body.received).toBe(offset + chunk.length);
  }
  return `${backupUploadBase}/${uploadId}`;
}

it.each([false, true])('uploads and restores its own file with the same preview (over 20 MiB: %s)', async large => {
  const ctx = await context();
  const api = request(ctx.server);
  const original = ctx.store.createSnapshot();
  const source = await context();
  source.store.writeSchedules([{ date: '2026-12-01', projects: [{ id: 'large-test', name: '排期' }], custom: { name: '完整' } }]);
  if (large) {
    source.store.replaceHistory(Array.from({ length: 11000 }, (_, i) => ({
      id: i + 1, ts: '2026-12-07T00:00:00Z', action: '操作', detail: 'a'.repeat(1900)
    })));
  }
  const downloaded = await request(source.server).get('/api/backups/export').set(admin).expect(200);
  const bytes = Buffer.from(downloaded.text);
  expect(bytes.length > 20 * MiB).toBe(large);
  const url = await stageFile(api, bytes);
  await api.post(`${url}/restore`).set(admin).expect(409);
  const preview = await api.post(`${url}/inspect`).set(admin).expect(200);
  expect(preview.body).toMatchObject({
    checksumVerified: true,
    dateRange: { start: '2026-12-01', end: '2026-12-01' },
    summary: { schedulesCount: 1, projectsCount: 1, templatesCount: 0, historyCount: large ? 11000 : 0 }
  });
  expect(ctx.store.createSnapshot()).toEqual(original);
  const confirmations = await Promise.all([api.post(`${url}/restore`).set(admin), api.post(`${url}/restore`).set(admin)]);
  expect(confirmations.map(response => response.status).sort()).toEqual([200, 409]);
  expect(ctx.backupService.exportBackupDocument().data).toEqual(downloaded.body.data);
  expect(await fs.readdir(path.join(ctx.store.dataDir, '.tmp'))).toEqual([]);
}, 15000);

it('bounds, validates, and cancels staged uploads before saving backup data', async () => {
  const ctx = await context();
  const api = request(ctx.server);
  const original = ctx.store.createSnapshot();
  await api.post(backupUploadBase).send({ size: 1 }).expect(401);
  await api.post(backupUploadBase).set(admin).send({ size: 65 * MiB }).expect(413);
  const started = await api.post(backupUploadBase).set(admin).send({ size: 2 * MiB }).expect(201);
  const url = `${backupUploadBase}/${started.body.uploadId}`;
  await api.post(`${url}/inspect`).set(admin).expect(409);
  await api.put(`${url}?offset=0`).set('Content-Type', 'application/octet-stream').send(Buffer.from([0])).expect(401);
  await api.put(`${url}?offset=0`).set(chunkHeaders).send(Buffer.alloc(MiB + 1)).expect(413);
  await api.put(`${url}?offset=1`).set(chunkHeaders).send(Buffer.from([0])).expect(409);
  await api.delete(url).set(admin).expect(204);
  await api.post(`${url}/inspect`).set(admin).expect(404);
  const invalid = await stageFile(api, Buffer.from('{'));
  await api.post(`${invalid}/inspect`).set(admin).expect(400);
  await api.delete(invalid).set(admin).expect(204);
  expect(ctx.store.createSnapshot()).toEqual(original);
  expect(await fs.readdir(path.join(ctx.store.dataDir, '.tmp'))).toEqual([]);
});

it('discards a failed file upload if temporary space runs out', async () => {
  const ctx = await context();
  const api = request(ctx.server);
  const original = ctx.store.createSnapshot();
  const started = await api.post(backupUploadBase).set(admin).send({ size: 2 }).expect(201);
  const url = `${backupUploadBase}/${started.body.uploadId}`;
  const write = vi.spyOn(fs, 'appendFile').mockRejectedValueOnce(Object.assign(new Error('test disk is full'), { code: 'ENOSPC' }));
  try {
    await api.put(`${url}?offset=0`).set(chunkHeaders).send(Buffer.from('{}')).expect(507);
  } finally {
    write.mockRestore();
  }
  await api.post(`${url}/inspect`).set(admin).expect(404);
  expect(ctx.store.createSnapshot()).toEqual(original);
  expect(await fs.readdir(path.join(ctx.store.dataDir, '.tmp'))).toEqual([]);
});

it('detects temporary file corruption between checking and restoring', async () => {
  const ctx = await context();
  const api = request(ctx.server);
  const original = ctx.store.createSnapshot();
  const legacy = Buffer.from(JSON.stringify({ appVersion: '2.63', settings: {}, schedules: [] }));
  const url = await stageFile(api, legacy);
  await api.post(`${url}/inspect`).set(admin).expect(200);
  const tempDir = path.join(ctx.store.dataDir, '.tmp');
  const [upload] = await fs.readdir(tempDir);
  await fs.writeFile(path.join(tempDir, upload, 'backup.json'), legacy.toString().replace('2.63', '2.64'));
  await api.post(`${url}/restore`).set(admin).expect(409);
  expect(ctx.store.createSnapshot()).toEqual(original);
});

it('does not restore a staged file after another recovery changes the database', async () => {
  const ctx = await context();
  const api = request(ctx.server);
  const legacy = Buffer.from(JSON.stringify({ appVersion: '2.63', settings: {}, schedules: [] }));
  const url = await stageFile(api, legacy);
  const checked = await api.post(`${url}/inspect`).set(admin).expect(200);
  expect(checked.body.checksumVerified).toBe(false);
  expect(checked.body.warnings.join(' ')).toContain('未包含操作历史');
  await ctx.backupService.restorePayload({ settings: {}, schedules: [{ date: '2026-12-01', projects: [{ name: '先确认的恢复' }] }] });
  await api.post(`${url}/restore`).set(admin).expect(409);
  expect(ctx.store.readSchedules()[0].projects[0].name).toBe('先确认的恢复');
  await api.delete(url).set(admin).expect(204);
});

it('verifies named backup files and distinguishes matching-time operations by ID and multiplicity', async () => {
  const ctx = await context();
  const file = path.join(ctx.root, '排期备份_2026-12-07.json');
  const ts = '2026-12-07T00:00:00.000Z';
  const record = { ts, action: '改期' };
  await fs.writeFile(file, JSON.stringify({ settings: {}, schedules: [], history: [
    { ...record, id: 10, detail: '项目甲', extension: { retain: true } },
    { ...record, id: 11, detail: '项目乙' },
    { ...record, detail: '无 ID' },
    { ...record, detail: '无 ID' }
  ] }));
  const script = fileURLToPath(new URL('../../scripts/verify-backups.mjs', import.meta.url));
  const report = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  expect(report.status, report.stderr).toBe(0);
  expect(report.stdout).toContain('"historyCount":4');
});
