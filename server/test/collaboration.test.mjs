import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import appModule from '../app.js';
const cleanup = [];
afterEach(async () => { vi.restoreAllMocks(); for (const fn of cleanup.splice(0).reverse()) await fn(); });
async function context() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-collaboration-'));
  const ctx = appModule.createApp({ dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups'), backupPassword: 'isolated-test-admin' });
  await ctx.store.ensureBootstrapFiles();
  const server = http.createServer(ctx.app); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => { ctx.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); ctx.stop(); await fs.rm(root, { recursive: true, force: true }); });
  return { ...ctx, server };
}

it('rejects a stale move and undoes a successful subsequent move by the committed dates', async () => {
  const ctx = await context();
  const [monday, tuesday, wednesday, empty] = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
  ctx.store.writeSchedules([{ date: monday, projects: [{ id: 'card', name: '同一项目' }] }, { date: empty, id: 'historical-empty', projects: [] }]);
  const client = request(ctx.server);
  const epoch = ctx.store.getDataEpoch();
  const move = (expectedSourceDate, targetDate) => client.post('/api/schedules/batch').set('X-Data-Epoch', epoch)
    .send({ action: 'move', projectIds: ['card'], params: { expectedSourceDate, targetDate } });
  await move(monday, tuesday).expect(200);
  const rejected = await move(monday, wednesday).expect(409);
  expect(rejected.body.code).toBe('SCHEDULE_CONFLICT');
  expect(ctx.store.readScheduleByDate(tuesday).projects.map(project => project.id)).toEqual(['card']);
  const { body: moved } = await move(tuesday, wednesday).expect(200);
  expect(moved.changedDates).toEqual([tuesday, wednesday]);
  expect(ctx.store.readAllHistory().filter(record => record.action === '移动项目')).toHaveLength(2);
  await client.post('/api/schedules/dates').set('X-Data-Epoch', epoch).send({
    changes: moved.changedDates.map(date => ({
      date, expectedProjects: moved.schedules[date] || [], projects: moved.beforeSchedules[date] || []
    }))
  }).expect(200);
  expect(ctx.store.readSchedules().flatMap(day => day.projects.map(project => [day.date, project.id]))).toEqual([[tuesday, 'card']]);
  expect(ctx.store.readScheduleByDate(empty)).toEqual({ date: empty, id: 'historical-empty', projects: [] });
  const project = ctx.store.readScheduleByDate(tuesday).projects[0];
  await client.patch('/api/schedules/projects/card').send({ sourceDate: tuesday, date: tuesday,
    expectedProject: project, project: { ...project, name: '只改名' } }).expect(200);
  expect(ctx.store.readScheduleByDate(empty).id).toBe('historical-empty');
});

it('rolls back a batch move when its history record cannot be saved', async () => {
  const ctx = await context();
  const source = '2026-12-07';
  ctx.store.writeSchedules([{ date: source, projects: [{ id: 'card', name: '保留原始项目' }] }]);
  const before = ctx.store.createSnapshot();
  ctx.store.db.exec("CREATE TRIGGER fail_batch_history BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT, 'forced history failure'); END;");
  await request(ctx.server).post('/api/schedules/batch').send({ action: 'move', projectIds: ['card'],
    params: { expectedSourceDate: source, targetDate: '2026-12-08' } }).expect(500);
  expect(ctx.store.createSnapshot()).toEqual(before);
});

it('rejects a stale settings draft atomically while preserving the first editor’s changes', async () => {
  const ctx = await context();
  const a = (await request(ctx.server).get('/api/settings')).body;
  const b = (await request(ctx.server).get('/api/settings')).body;
  await request(ctx.server).post('/api/settings').send({ expectedRevision: a.settingsRevision, customRoleOptions: { director: ['页面甲新增'] } }).expect(200);
  const before = ctx.store.createSnapshot();
  const rejected = await request(ctx.server).post('/api/settings').send({ expectedRevision: b.settingsRevision, customRoleOptions: { director: ['旧草稿'] } }).expect(409);
  expect(rejected.body.code).toBe('SETTINGS_CONFLICT'); expect(ctx.store.createSnapshot()).toEqual(before);
  expect(ctx.store.readSettings()).not.toHaveProperty('expectedRevision');
  const fresh = (await request(ctx.server).get('/api/settings')).body;
  await request(ctx.server).post('/api/settings').send({ ...fresh, expectedRevision: fresh.settingsRevision, commonLocations: ['新影棚'] }).expect(200);
  expect(ctx.store.readSettings()).not.toHaveProperty('settingsRevision');
});

it('detects settings changed by personnel maintenance too', async () => {
  const ctx = await context();
  ctx.store.writeSettings({ ...ctx.store.readSettings(), commonDirectors: ['甲'] });
  const before = (await request(ctx.server).get('/api/settings')).body;
  await request(ctx.server).post('/api/schedules/personnel').send({ action: 'rename', source: { name: '甲', roleKey: 'director' }, target: { name: '乙' } }).expect(200);
  await request(ctx.server).post('/api/settings').send({ ...before, expectedRevision: before.settingsRevision }).expect(409);
  expect(ctx.store.readSettings().commonDirectors).toEqual(['乙']);
});

it('invalidates old operations even when the restored project snapshot is byte-identical', async () => {
  const ctx = await context();
  const created = await request(ctx.server).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '同一排期' } }).expect(200);
  const epoch = created.headers['x-data-epoch'];
  const document = ctx.backupService.exportBackupDocument();
  await ctx.backupService.restorePayload(document);
  const restoredEpoch = (await request(ctx.server).get('/api/schedules')).headers['x-data-epoch'];
  expect(restoredEpoch).not.toBe(epoch);
  const rejected = await request(ctx.server).post('/api/schedules/dates').set('x-data-epoch', epoch)
    .send({ changes: [{ date: '2026-12-01', expectedProjects: created.body.projects, projects: [] }] }).expect(409);
  expect(rejected.body.code).toBe('DATA_RESTORED'); expect(ctx.store.readSchedules()[0].projects).toHaveLength(1);
  await request(ctx.server).post('/api/schedules/dates').set('x-data-epoch', restoredEpoch)
    .send({ changes: [{ date: '2026-12-01', expectedProjects: created.body.projects, projects: [] }] }).expect(200);
});

it('protects writes during asynchronous snapshot publication and releases the guard after restoration', async () => {
  const ctx = await context();
  const originalRename = fs.rename.bind(fs);
  let entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  vi.spyOn(fs, 'rename').mockImplementationOnce(async (...args) => { entered(); await barrier; return originalRename(...args); });
  const restoring = ctx.backupService.restorePayload({ settings: {}, schedules: [] });
  await started;
  try {
    const response = await request(ctx.server).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '恢复期间不能丢失的草稿' } }).expect(423);
    expect(response.body.code).toBe('RESTORE_IN_PROGRESS');
    await request(ctx.server).get('/api/schedules').expect(200);
  } finally { release(); await restoring; }
  expect(ctx.store.isRestoring()).toBe(false);
  await request(ctx.server).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '恢复后可继续创建' } }).expect(200);
});

it('releases restoration protection and keeps the old epoch if publishing a recovery snapshot fails', async () => {
  const ctx = await context(); const epoch = ctx.store.getDataEpoch();
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('forced disk failure'));
  await expect(ctx.backupService.restorePayload({ settings: {}, schedules: [] })).rejects.toThrow('forced disk failure');
  expect(ctx.store.isRestoring()).toBe(false); expect(ctx.store.getDataEpoch()).toBe(epoch);
});
