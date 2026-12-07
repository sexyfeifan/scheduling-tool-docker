import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import appModule from '../app.js';
import format from '../services/backupFormat.js';
import storeModule from '../services/sqliteStore.js';
import Database from 'better-sqlite3';

const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
it.each(['', '{"2026-12-01":'])('retries an invalid existing legacy schedules file after it is repaired: %s', async contents => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-legacy-retry-'));
  const store = storeModule.createSqliteStore({ dataDir: root, backupDir: path.join(root, 'backups') });
  cleanups.push(async () => { if (store.db?.open) store.db.close(); await fs.rm(root, { recursive: true, force: true }); });
  const file = path.join(root, 'schedules.json');
  await fs.writeFile(file, contents);
  await expect(store.ensureBootstrapFiles()).rejects.toThrow('schedules.json');
  await fs.writeFile(file, JSON.stringify({ '2026-12-01': [{ name: '修正后的项目' }] }));
  await store.ensureBootstrapFiles();
  expect(store.readSchedules()[0].projects[0].name).toBe('修正后的项目');
});

it('backs up committed WAL rows before migration even when a reader pins the WAL', async () => {
  const fixture = await context();
  const { store } = fixture;
  store.db.exec("DELETE FROM schema_migrations WHERE version >= 5; DELETE FROM version WHERE key = 'protected_history_id'");
  store.db.pragma('wal_checkpoint(TRUNCATE)');
  const reader = new Database(store.dbPath, { readonly: true });
  cleanups.push(() => { if (reader.open) reader.close(); });
  reader.exec('BEGIN');
  expect(reader.prepare('SELECT COUNT(*) AS count FROM schedules').get().count).toBe(0);
  store.writeSchedules([{ id: 'latest-date', date: '2026-12-01', projects: [{ id: 'latest-project', name: '已提交写入' }] }]);
  store.replaceHistory([{ id: 17, ts: '2020-01-01T00:00:00Z', action: '已有历史', detail: '必须保留' }]);
  const upgraded = storeModule.createSqliteStore({ dataDir: store.dataDir, backupDir: store.backupDir });
  cleanups.push(() => { if (upgraded.db?.open) upgraded.db.close(); });
  await upgraded.ensureBootstrapFiles();
  const [folder] = (await fs.readdir(store.backupDir)).filter(name => name.startsWith('before_migration_'));
  const snapshot = new Database(path.join(store.backupDir, folder, 'app.db'), { readonly: true });
  try {
    expect(snapshot.pragma('quick_check', { simple: true })).toBe('ok');
    expect(snapshot.prepare('SELECT id FROM schedules').get()?.id).toBe('latest-date');
    expect(snapshot.prepare('SELECT id, detail FROM history').get()).toEqual({ id: 17, detail: '必须保留' });
  } finally { snapshot.close(); }
  upgraded.appendHistory({ action: '启动' });
  expect(upgraded.readAllHistory().map(record => record.action)).toEqual(['已有历史', '启动']);
});

it('aborts migration when a physical snapshot cannot be written, then permits retry', async () => {
  const fixture = await context();
  fixture.store.db.exec('DELETE FROM schema_migrations WHERE version >= 5');
  fixture.store.writeSchedules([{ id: 'keep-date', date: '2026-12-01', projects: [{ name: '原始项目' }] }]);
  const backupDir = path.join(fixture.root, 'retry-backups');
  await fs.writeFile(backupDir, 'occupied by a file');
  const upgraded = storeModule.createSqliteStore({ dataDir: fixture.store.dataDir, backupDir });
  cleanups.push(() => { if (upgraded.db?.open) upgraded.db.close(); });
  await expect(upgraded.ensureBootstrapFiles()).rejects.toThrow();
  expect(fixture.store.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version).toBe(4);
  await fs.rm(backupDir);
  await upgraded.ensureBootstrapFiles();
  expect(upgraded.readScheduleByDate('2026-12-01').id).toBe('keep-date');
});

it('protects historical records once per application release, including prior writes after schema migration', async () => {
  const { store } = await context();
  // The schema has already been upgraded. Another release now opens this database.
  store.db.prepare("INSERT INTO version (key, value) VALUES ('history_protected_app_version', '3.86')").run();
  store.replaceHistory([{ id: 7, ts: '2020-12-05T04:00:00Z', action: '上一个版本的新增记录' }]);
  store.protectHistoryOnReleaseStartup();
  store.appendHistory({ action: '第一条启动记录' });
  store.db.prepare("UPDATE history SET ts = '2020-12-05T04:00:00Z' WHERE id > 7").run();
  store.protectHistoryOnReleaseStartup();
  store.appendHistory({ action: '同版本再次启动' });
  expect(store.readAllHistory().map(record => record.action)).toEqual([
    '上一个版本的新增记录', '同版本再次启动'
  ]);
});
async function context() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-data-safety-'));
  const ctx = appModule.createApp({ dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups'), backupPassword: 'isolated-test-admin' });
  await ctx.store.ensureBootstrapFiles();
  const server = http.createServer(ctx.app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => { ctx.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); ctx.stop(); await fs.rm(root, { recursive: true, force: true }); });
  return { ...ctx, root, server };
}

it.each([
  {}, { unrelated: true }, { schedules: [] }, { settings: {}, schedules: null },
  { settings: {}, schedules: { invalid: [] } },
  { settings: {}, schedules: [{ date: '2026-02-30', projects: [] }] },
  { settings: {}, schedules: [{ date: '2026-12-01', projects: [null] }] },
  { settings: {}, schedules: [{ date: '2026-12-01', projects: [{ name: '甲' }] }, { date: '2026-12-01', projects: [{ name: '乙' }] }] },
  { settings: {}, schedules: [], history: [{ action: 'missing timestamp' }] },
  { format: 'other-tool', settings: {}, schedules: [] },
  { dataSchemaVersion: 999, settings: {}, schedules: [] },
  { dataSchemaVersion: 'invalid-version', settings: {}, schedules: [] }
])('rejects invalid backup without creating a recovery snapshot or replacing any data: %j', async backup => {
  const ctx = await context();
  ctx.store.writeSchedules([{ date: '2026-12-01', projects: [{ id: 'keep', name: '必须保留' }] }]);
  const before = ctx.store.createSnapshot();
  await expect(ctx.backupService.restorePayload(backup)).rejects.toThrow();
  expect(ctx.store.createSnapshot()).toEqual(before);
  expect(await fs.readdir(ctx.store.backupDir)).toEqual([]);
});

it('supports an explicitly empty legacy backup and preserves its complete recovery point', async () => {
  const ctx = await context();
  ctx.store.writeSchedules([{ date: '2026-12-01', projects: [{ name: '恢复前数据' }] }]);
  await ctx.backupService.restorePayload({ settings: {}, schedules: [] });
  expect(ctx.store.readSchedules()).toEqual([]);
  const folders = await fs.readdir(ctx.store.backupDir);
  const snapshot = JSON.parse(await fs.readFile(path.join(ctx.store.backupDir, folders[0], 'backup.json'), 'utf8'));
  expect(snapshot.data.schedules[0].projects[0].name).toBe('恢复前数据');
});

it('preserves over-limit historical projects, options, long values and extensions through maintenance and re-export', async () => {
  const ctx = await context();
  const name = '长名称'.repeat(70);
  const input = { settings: { commonDirectors: Array.from({ length: 251 }, (_, i) => `人员${i}`),
    extensionSettings: { retained: ['全部', 1, null] },
    projectTemplates: [{ id: 't', name: '历史模板', extension: { retain: true }, defaults: { name, platforms: Array.from({ length: 15 }, (_, i) => `平台${i}`) } }] },
  schedules: [{ date: '2026-12-01', projects: Array.from({ length: 501 }, (_, i) => ({ id: `p${i}`, name: name + i,
    director: '人员'.repeat(100), customFields: { note: '备注'.repeat(300) }, retiredPlugin: { retain: [i] } })) }] };
  await ctx.backupService.restorePayload(input);
  expect(ctx.store.readSettings().commonDirectors).toEqual(input.settings.commonDirectors);
  expect(ctx.store.readSettings().extensionSettings).toEqual(input.settings.extensionSettings);
  expect(ctx.store.readSettings().projectTemplates[0]).toMatchObject(input.settings.projectTemplates[0]);
  const saved = ctx.store.readSchedules()[0].projects;
  expect(saved).toHaveLength(501); expect(saved[500].name).toBe(name + 500);
  expect(saved[0].director).toBe(input.schedules[0].projects[0].director);
  expect(saved[0].customFields.note).toBe(input.schedules[0].projects[0].customFields.note);
  expect(saved[500].legacyFields.retiredPlugin).toEqual({ retain: [500] });
  await request(ctx.server).post('/api/schedules').send({ date: '2026-12-01', projects: saved, expectedProjects: saved }).expect(200);
  await request(ctx.server).post('/api/schedules/batch').send({ action: 'updateStatus', projectIds: ['p0'], params: { status: '已完成' } }).expect(200);
  expect(ctx.store.readSchedules()[0].projects).toHaveLength(501);
  expect(ctx.store.readSchedules()[0].projects[500].name).toBe(name + 500);
  const backup = ctx.backupService.exportBackupDocument();
  await ctx.backupService.restorePayload(backup);
  expect(ctx.backupService.exportBackupDocument().data).toEqual(backup.data);
});

it('keeps new-entry limits explicit rather than returning a silently truncated success', async () => {
  const ctx = await context();
  await request(ctx.server).post('/api/schedules').send({ date: '2026-12-01', projects: Array.from({ length: 501 }, (_, i) => ({ name: `新项目${i}` })) }).expect(409);
  expect(ctx.store.readSchedules()).toEqual([]);
});

it('rolls back schedules, settings and history together if restoration fails after the first writes', async () => {
  const ctx = await context();
  ctx.store.writeSchedules([{ date: '2026-12-01', projects: [{ id: 'original', name: '保留' }] }]);
  ctx.store.appendHistory({ action: '保留历史' });
  const before = ctx.store.createSnapshot();
  ctx.store.db.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT, 'forced restore failure'); END;");
  await expect(ctx.backupService.restorePayload({ settings: { commonDirectors: ['不同设置'] }, schedules: [], history: [{ id: 9, ts: '2026-12-01T00:00:00Z', action: '恢复历史' }] })).rejects.toThrow('恢复备份失败');
  expect(ctx.store.createSnapshot()).toEqual(before);
  expect((await fs.readdir(ctx.store.backupDir)).filter(name => name.startsWith('before_restore'))).toHaveLength(1);
});

it('keeps current-format extensions and long access tokens intact through export and restore', async () => {
  const ctx = await context();
  const settings = { ...ctx.store.readSettings(), extension: { nested: ['保留'] }, access: { shareEnabled: true, sharePath: 'canbox', shareToken: 'x'.repeat(150), extension: { retained: true } } };
  const document = format.createBackupDocument({ settings, schedules: [], history: [] });
  await ctx.backupService.restorePayload(document);
  expect(ctx.store.readSettings().access).toMatchObject(settings.access);
  expect(ctx.store.readSettings().extension).toEqual(settings.extension);
  expect(ctx.backupService.exportBackupDocument().data.settings).toEqual(ctx.store.readSettings());
});

it('imports JSON exactly once and never resurrects deleted projects or rolls back settings after restart', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-json-migration-'));
  const options = { dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups') };
  const stores = [];
  cleanups.push(async () => { for (const store of stores) if (store.db?.open) store.db.close(); await fs.rm(root, { recursive: true, force: true }); });
  await fs.mkdir(options.dataDir);
  const original = JSON.stringify({ '2026-12-01': [{ name: '旧 JSON 项目' }] });
  await fs.writeFile(path.join(options.dataDir, 'schedules.json'), original);
  await fs.writeFile(path.join(options.dataDir, 'settings.json'), JSON.stringify({ commonDirectors: ['旧值'], opaque: { keep: true } }));
  const first = storeModule.createSqliteStore(options); stores.push(first); await first.ensureBootstrapFiles();
  expect(first.readSchedules()).toHaveLength(1);
  first.deleteScheduleDate('2026-12-01'); first.writeSettings({ ...first.readSettings(), commonDirectors: ['新值'] }); first.db.close();
  const second = storeModule.createSqliteStore(options); stores.push(second); await second.ensureBootstrapFiles();
  expect(second.readSchedules()).toEqual([]); expect(second.readSettings().commonDirectors).toEqual(['新值']);
  expect(second.readSettings().opaque).toEqual({ keep: true });
  expect(await fs.readFile(path.join(options.dataDir, 'schedules.json'), 'utf8')).toBe(original);
});

it('does not import stale JSON into an already existing intentionally empty SQLite database', async () => {
  const ctx = await context();
  await fs.writeFile(path.join(ctx.store.dataDir, 'schedules.json'), JSON.stringify({ '2026-12-01': [{ name: '不能复活' }] }));
  ctx.store.db.prepare("DELETE FROM version WHERE key = 'legacy_json_state'").run();
  const second = storeModule.createSqliteStore({ dataDir: ctx.store.dataDir, backupDir: ctx.store.backupDir });
  try { await second.ensureBootstrapFiles(); expect(second.readSchedules()).toEqual([]); } finally { second.db.close(); }
});

it('serves a complete backup preview through the authenticated API path', async () => {
  const ctx = await context();
  const created = await ctx.backupService.createBackup();
  await request(ctx.server).get('/api' + created.backupPath).expect(401);
  const preview = await request(ctx.server).get('/api' + created.backupPath).set('x-admin-password', 'isolated-test-admin').expect(200);
  expect(format.inspectBackupDocument(preview.body).summary.projectsCount).toBe(0);
});

it('never includes private settings in a personnel-update event delivered to an unauthenticated editor stream', async () => {
  const ctx = await context();
  ctx.store.writeSettings({ ...ctx.store.readSettings(), commonDirectors: ['旧名'], access: { shareToken: 'synthetic-share-secret' }, webhook: { url: 'https://example.invalid/synthetic-hook' } });
  const abort = new globalThis.AbortController();
  const response = await fetch(`http://127.0.0.1:${ctx.server.address().port}/events`, { signal: abort.signal });
  const reader = response.body.getReader(); await reader.read();
  try {
    await request(ctx.server).post('/api/schedules/personnel').send({ action: 'rename', source: { name: '旧名', roleKey: 'director' }, target: { name: '新名' } }).expect(200);
    let text = '';
    while (!text.includes('settingsUpdate')) text += new globalThis.TextDecoder().decode((await reader.read()).value);
    expect(text).not.toContain('synthetic-share-secret'); expect(text).not.toContain('synthetic-hook'); expect(text).not.toContain('editPasswordHash');
    expect(text).toContain('新名');
  } finally { abort.abort(); await reader.cancel().catch(() => {}); }
});

it('retries a failed first JSON import atomically instead of accepting half the old data', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-json-retry-'));
  const options = { dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups') };
  const stores = [];
  cleanups.push(async () => { for (const store of stores) if (store.db?.open) store.db.close(); await fs.rm(root, { recursive: true, force: true }); });
  await fs.mkdir(options.dataDir);
  await fs.writeFile(path.join(options.dataDir, 'schedules.json'), JSON.stringify({ '2026-12-01': [{ name: '完整迁移' }] }));
  await fs.writeFile(path.join(options.dataDir, 'settings.json'), '{broken');
  const first = storeModule.createSqliteStore(options); stores.push(first);
  await expect(first.ensureBootstrapFiles()).rejects.toThrow();
  const failedDb = new Database(first.dbPath, { readonly: true });
  try {
    expect(failedDb.prepare('SELECT * FROM schedules').all()).toEqual([]);
    expect(failedDb.prepare("SELECT value FROM version WHERE key='legacy_json_state'").get().value).toBe('pending');
  } finally { failedDb.close(); }
  await fs.writeFile(path.join(options.dataDir, 'settings.json'), JSON.stringify({ extension: { intact: true } }));
  const second = storeModule.createSqliteStore(options); stores.push(second); await second.ensureBootstrapFiles();
  expect(second.readSchedules()[0].projects[0].name).toBe('完整迁移');
  expect(second.readSettings().extension).toEqual({ intact: true });
  expect(second.db.prepare("SELECT value FROM version WHERE key='legacy_json_state'").get().value).toBe('complete');
});

it('retains duplicate legacy IDs and arbitrary previous ID metadata while assigning usable unique IDs', async () => {
  const ctx = await context();
  await ctx.backupService.restorePayload({ settings: {}, schedules: [{ date: '2026-12-01', projects: [
    { id: 'same', name: '甲' }, { id: 'same', name: '乙', legacyFields: { originalProjectIds: { opaque: '旧扩展' } } }
  ] }] });
  const projects = ctx.store.readSchedules()[0].projects;
  expect(new Set(projects.map(project => project.id)).size).toBe(2);
  expect(projects[1].legacyFields.originalProjectIds).toEqual([{ opaque: '旧扩展' }, 'same']);
  const document = ctx.backupService.exportBackupDocument(); await ctx.backupService.restorePayload(document);
  expect(ctx.backupService.exportBackupDocument().data).toEqual(document.data);
});
