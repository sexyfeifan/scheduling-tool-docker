import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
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
