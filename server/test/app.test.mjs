import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import http from 'node:http';

import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import appModule from '../app.js';
import configModule from '../config.js';
import loggerModule from '../logger.js';

const { createApp } = appModule;
const { validateRuntimeConfig } = configModule;

async function createTempApp(options = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-tool-'));
  const dataDir = path.join(rootDir, 'data');
  const backupDir = path.join(rootDir, 'backups');
  const { app, backupService, store, stop } = createApp({
    ...options,
    backupPassword: options.backupPassword || 'admin-test',
    dataDir,
    backupDir
  });

  await store.ensureBootstrapFiles();
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { app: server, server, backupDir, backupService, dataDir, rootDir, stop, store };
}

async function cleanup(target) {
  if (typeof target === 'string') {
    await fs.rm(target, { recursive: true, force: true });
    return;
  }
  // 每个上下文持有自己的监听服务，避免每次请求重新分配端口及复用短命连接。
  target.server?.closeAllConnections();
  if (target.server) await new Promise(resolve => target.server.close(resolve));
  target.stop();
  await fs.rm(target.rootDir, { recursive: true, force: true });
}

const cleanupTargets = [];

afterEach(async () => {
  await Promise.all(cleanupTargets.splice(0).map(cleanup));
});

// 这些集成测试会创建并销毁独立 SQLite 目录；显式串行可避免并行钩子
// 清理到仍在请求中的上下文，从而造成随机 404/未持久化等假失败。
describe.sequential('Scheduling Tool API', () => {
  it('preserves optional workflows and unknown node metadata through edit and complete restore', async () => {
    const ctx = await createTempApp(); cleanupTargets.push(ctx);
    const workflow = { schemaVersion: 1, owner: '负责人甲', dueDate: '2026-12-10', extension: { retained: true },
      nodes: [{ id: 'node_test', title: '剪辑', assignee: '剪辑甲', dueDate: '2026-12-05', status: 'done', completedAt: '2026-12-01T01:00:00Z', extra: { retain: 'all' } }] };
    const first = await request(ctx.app).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '制作流程', workflow, endTime: '18:00' } }).expect(200);
    expect(first.body.project.workflow).toEqual(workflow);
    const changed = await request(ctx.app).patch(`/api/schedules/projects/${first.body.project.id}`).send({ sourceDate: '2026-12-01', date: '2026-12-02', project: { ...first.body.project, name: '改名不丢节点' }, expectedProject: first.body.project }).expect(200);
    expect(changed.body.project.workflow).toEqual(workflow);
    const document = ctx.backupService.exportBackupDocument(); await ctx.backupService.restorePayload(document);
    expect(ctx.store.readSchedules()[0].projects[0].workflow).toEqual(workflow);
    expect(ctx.store.readSchedules()[0].projects[0].endTime).toBe('18:00');
  });

  it('distinguishes confirmed cross-midnight overlap from same-day reminders', async () => {
    const ctx = await createTempApp(); cleanupTargets.push(ctx);
    for (const [date, name, startTime, endTime] of [['2026-12-01', '跨夜', '23:00', '01:00'], ['2026-12-02', '凌晨', '00:30', '02:00'], ['2026-12-02', '下午', '14:00', '15:00']]) {
      await request(ctx.app).post('/api/schedules/projects').send({ date, project: { name, director: '测试甲', startTime, endTime } }).expect(200);
    }
    const response = await request(ctx.app).get('/api/schedules/conflicts?start=2026-12-02&end=2026-12-02').expect(200);
    expect(response.body.conflicts[0].kind).toBe('overlap'); expect(response.body.conflicts[0].overlapCount).toBe(1);
    expect(response.body.conflicts[0].overlaps[0].projects).toEqual(['跨夜', '凌晨']);
    const calendar = await request(ctx.app).get('/api/calendar?start=2026-12-01&end=2026-12-02').expect(200);
    expect(calendar.text).toContain('DTEND:20261202T010000');
  });

  it('publishes unique complete concurrent backups and drills recovery without touching live data', async () => {
    const replica = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-replica-')); cleanupTargets.push(replica);
    const ctx = await createTempApp({ backupReplicaDir: replica }); cleanupTargets.push(ctx);
    await request(ctx.app).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '演练不能覆盖', legacyFields: { extra: { complete: true } } } }).expect(200);
    const original = ctx.store.createSnapshot();
    const backups = await Promise.all([ctx.backupService.createBackup(), ctx.backupService.createBackup(), ctx.backupService.createBackup()]);
    expect(new Set(backups.map(item => item.backupPath)).size).toBe(3);
    expect((await fs.readdir(replica)).filter(name => name.startsWith('backup_'))).toHaveLength(3);
    expect((await fs.readdir(ctx.backupDir)).some(name => name.startsWith('.pending-'))).toBe(false);
    const document = ctx.backupService.exportBackupDocument();
    const verified = await request(ctx.app).post('/api/backups/verify').set('x-admin-password', 'admin-test').send({ backup: document }).expect(200);
    expect(verified.body.verified).toBe(true); expect(ctx.store.createSnapshot()).toEqual(original);
  });

  it('uses custom and legacy personnel consistently in search, statistics, CSV and conflicts', async () => {
    const ctx = await createTempApp(); cleanupTargets.push(ctx);
    await request(ctx.app).post('/api/settings').send({ roleCategories: [{ key: 'makeup', label: '化妆', type: 'checkbox' }], customRoleOptions: { makeup: ['化妆甲'] } }).expect(200);
    for (const name of ['项目甲', '=项目乙']) await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-12-01', project: { name, customFields: { makeup: '化妆甲' } } }).expect(200);
    const search = await request(ctx.app).get('/api/schedules/search').query({ person: '化妆甲', role: '化妆' }).expect(200);
    expect(search.body.total).toBe(2);
    const stats = await request(ctx.app).get('/api/statistics').expect(200);
    expect(stats.body.personnelTop).toContainEqual(expect.objectContaining({ name: '化妆甲', count: 2 }));
    const conflict = await request(ctx.app).get('/api/schedules/conflicts?start=2026-12-01&end=2026-12-01').expect(200);
    expect(conflict.body.total).toBe(1);
    expect(conflict.body.conflicts[0].kind).toBe('same-day');
    const csv = await request(ctx.app).get('/api/export/excel').expect(200);
    expect(csv.text).toContain('化妆'); expect(csv.text).toContain('化妆甲'); expect(csv.text).toContain("'=项目乙");
    await request(ctx.app).post('/api/schedules/projects').send({ date: '2026-12-01', project: { name: '已取消', status: '取消', customFields: { makeup: '化妆甲' } } }).expect(200);
    const after = await request(ctx.app).get('/api/schedules/conflicts?start=2026-12-01&end=2026-12-01').expect(200);
    expect(after.body.conflicts[0].count).toBe(2);
  });

  it('optionally protects the workspace without hiding public share or requiring passwords for every move', async () => {
    const ctx = await createTempApp({ workspacePassword: 'workspace-test-password' });
    cleanupTargets.push(ctx);
    await request(ctx.app).get('/api/schedules').expect(401);
    await request(ctx.app).get('/api/ready').expect(200);
    await request(ctx.app).get('/api/schedules').auth('admin', 'wrong').expect(401);
    await request(ctx.app).post('/api/settings/access').auth('admin', 'workspace-test-password')
      .set('x-admin-password', 'admin-test').send({ shareEnabled: true, sharePath: 'canbox' }).expect(200);
    await request(ctx.app).get('/canbox').expect(200);
    await request(ctx.app).get('/api/share/bootstrap?path=canbox').expect(200);
    await request(ctx.app).post('/api/schedules/projects').auth('admin', 'workspace-test-password')
      .send({ date: '2026-12-01', project: { name: '工作区新增免二次确认' } }).expect(200);
  });

  it('rejects moves into a full date without silently truncating projects', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '不可截断' } }).expect(200);
    await request(ctx.app).post('/api/schedules').send({ date: '2026-10-08', projects: Array.from({ length: 500 }, (_, i) => ({ name: `已有项目${i}` })) }).expect(200);
    const before = (await request(ctx.app).get('/api/schedules')).body;
    await request(ctx.app).post('/api/schedules/batch').send({ action: 'move', projectIds: [first.body.project.id], params: { targetDate: '2026-10-08' } }).expect(409);
    expect((await request(ctx.app).get('/api/schedules')).body).toEqual(before);
  });

  it('keeps custom personnel arrays from older data and saves explicit clearing', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '旧自定义人员', customFields: { makeup: ['化妆甲', '化妆乙'], other: '保留' } } }).expect(200);
    expect(first.body.project.customFields.makeup).toBe('化妆甲、化妆乙');
    const changed = await request(ctx.app).patch(`/api/schedules/projects/${first.body.project.id}`).send({
      sourceDate: '2026-10-07', date: '2026-10-07', expectedProject: first.body.project,
      project: { ...first.body.project, customFields: { ...first.body.project.customFields, makeup: '' } }
    }).expect(200);
    expect(changed.body.project.customFields).toEqual({ makeup: '', other: '保留' });
  });

  it('rejects stale day saves and deletes without overwriting another user’s new project', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '项目A' } }).expect(200);
    await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '项目B' } }).expect(200);
    const before = (await request(ctx.app).get('/api/schedules')).body;
    const rejected = await request(ctx.app).post('/api/schedules').send({
      date: '2026-10-07', projects: first.body.projects, expectedProjects: first.body.projects
    }).expect(409);
    expect(rejected.body.code).toBe('SCHEDULE_CONFLICT');
    await request(ctx.app).delete('/api/schedules/2026-10-07')
      .send({ expectedProjects: first.body.projects }).expect(409);
    expect((await request(ctx.app).get('/api/schedules')).body).toEqual(before);
  });

  it('edits and moves a single project atomically with a stable ID and rejects a stale form', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '项目A', customFields: { notes: '保留' }, customNode: { completed: true } } }).expect(200);
    const original = first.body.project;
    await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '项目B' } }).expect(200);
    await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-08', project: { name: '项目C' } }).expect(200);
    const moved = await request(ctx.app).patch(`/api/schedules/projects/${original.id}`).send({
      sourceDate: '2026-10-07', date: '2026-10-08', expectedProject: original,
      project: { ...original, name: '项目A修改' }
    }).expect(200);
    expect(moved.body.project).toMatchObject({ id: original.id, customFields: original.customFields, legacyFields: original.legacyFields });
    expect(moved.body.schedules['2026-10-07'].map(p => p.name)).toEqual(['项目B']);
    expect(moved.body.schedules['2026-10-08'].map(p => p.name)).toEqual(['项目C', '项目A修改']);
    expect(moved.body.beforeSchedules['2026-10-07']).toHaveLength(2);
    await request(ctx.app).patch(`/api/schedules/projects/${original.id}`).send({
      sourceDate: '2026-10-07', date: '2026-10-09', expectedProject: original, project: original
    }).expect(409);
    expect((await request(ctx.app).get('/api/schedules')).body).toEqual(moved.body.schedules);
  });

  it('rolls back both dates if SQLite fails during a cross-date edit', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '不可丢失' } }).expect(200);
    const original = first.body.project;
    ctx.store.db.exec("CREATE TRIGGER reject_target BEFORE INSERT ON schedules WHEN NEW.date = '2026-10-08' BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
    await request(ctx.app).patch(`/api/schedules/projects/${original.id}`).send({
      sourceDate: '2026-10-07', date: '2026-10-08', expectedProject: original,
      project: { ...original, name: '修改失败' }
    }).expect(500);
    expect((await request(ctx.app).get('/api/schedules')).body).toEqual({ '2026-10-07': [original] });
  });

  it('rejects an entire multi-date undo when one date changed and preserves IDs on success', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const first = await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-07', project: { name: '待撤销' } }).expect(200);
    const changes = [
      { date: '2026-10-07', projects: [], expectedProjects: first.body.projects },
      { date: '2026-10-08', projects: first.body.projects, expectedProjects: [] }
    ];
    await request(ctx.app).post('/api/schedules/projects')
      .send({ date: '2026-10-08', project: { name: '别人新增' } }).expect(200);
    const current = (await request(ctx.app).get('/api/schedules')).body;
    await request(ctx.app).post('/api/schedules/dates').send({ changes }).expect(409);
    expect((await request(ctx.app).get('/api/schedules')).body).toEqual(current);
    changes[1].expectedProjects = current['2026-10-08'];
    changes[1].projects = [...current['2026-10-08'], ...first.body.projects];
    const saved = await request(ctx.app).post('/api/schedules/dates').send({ changes }).expect(200);
    expect(saved.body.schedules['2026-10-07']).toBeUndefined();
    expect(saved.body.schedules['2026-10-08'][1].id).toBe(first.body.project.id);
  });

  it('persists appearance settings through partial updates, share data and full backup recovery', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const appearance = { platforms: ['微博', '自定义渠道'], projectTypes: ['视频', '新类型'], typeColors: { '视频': '#123456', '新类型': '#abcdef' } };
    await request(ctx.app).post('/api/settings').send(appearance).expect(200);
    await request(ctx.app).post('/api/settings').send({ commonDirectors: ['张三'] }).expect(200);
    expect((await request(ctx.app).get('/api/settings')).body).toMatchObject(appearance);
    await request(ctx.app).post('/api/settings/access').set('x-admin-password', 'admin-test')
      .send({ shareEnabled: true, sharePath: 'canbox' }).expect(200);
    const share = await request(ctx.app).get('/api/share/bootstrap?path=canbox').expect(200);
    expect(share.body.settings.typeColors).toMatchObject(appearance.typeColors);
    const backup = await request(ctx.app).get('/api/backups/export').set('x-admin-password', 'admin-test').expect(200);
    expect(backup.body.data.settings).toMatchObject(appearance);
    await request(ctx.app).post('/api/settings').send({ platforms: ['其他'] }).expect(200);
    await request(ctx.app).post('/api/backups/import').set('x-admin-password', 'admin-test')
      .send({ backup: backup.body }).expect(200);
    expect((await request(ctx.app).get('/api/settings')).body).toMatchObject(appearance);
    const oldBackup = { settings: { commonDirectors: ['旧人员'] }, schedules: { '2026-01-01': [{ name: '旧项目', platforms: ['历史渠道'] }] } };
    await request(ctx.app).post('/api/backups/import').set('x-admin-password', 'admin-test')
      .send({ backup: oldBackup }).expect(200);
    expect((await request(ctx.app).get('/api/settings')).body.platforms).toContain('微博');
    expect((await request(ctx.app).get('/api/schedules')).body['2026-01-01'][0].platforms).toEqual(['历史渠道']);
  });

  it('returns health information', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const response = await request(ctx.app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.version).toBeTruthy();
    expect(response.body.dataDir).toBeUndefined();
    expect(response.body.backupDir).toBeUndefined();
  });

  it('handles legacy-format data gracefully via API', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    // Write legacy format data directly (simulates old version)
    await fs.writeFile(path.join(ctx.dataDir, 'schedules.json'), JSON.stringify([
      {
        date: '2026-04-21',
        projects: [{ name: '旧项目', type: '视频' }]
      }
    ], null, 2));

    // API should still work (SQLite store has its own data)
    const res = await request(ctx.app).get('/api/schedules');
    expect(res.status).toBe(200);
    expect(typeof res.body).toBe('object');

    // Health check should work
    const health = await request(ctx.app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
  });

  it('creates backups and restores data from them', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings')
      .send({ commonLocations: ['棚B'] })
      .expect(200);

    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-04-22',
        projects: [{ name: '恢复项目', location: '棚B', type: '视频' }]
      })
      .expect(200);

    const backupResponse = await request(ctx.app)
      .post('/api/backup')
      .set('x-admin-password', 'admin-test')
      .expect(200);

    await request(ctx.app)
      .delete('/api/schedules/2026-04-22')
      .expect(200);

    await request(ctx.app)
      .post('/api/settings')
      .send({ commonLocations: [] })
      .expect(200);

    await request(ctx.app)
      .post('/api/restore')
      .set('x-admin-password', 'admin-test')
      .send({ backupPath: backupResponse.body.backupPath })
      .expect(200);

    const schedulesResponse = await request(ctx.app).get('/api/schedules');
    const settingsResponse = await request(ctx.app).get('/api/settings');

    expect(schedulesResponse.body['2026-04-22'][0].name).toBe('恢复项目');
    expect(settingsResponse.body.commonLocations).toEqual(['棚B']);
  });

  it('recovers from corrupted data file by using .bak copy', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    // First write creates data and .bak
    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-04-23',
        projects: [{ name: '副本恢复', type: '平面' }]
      })
      .expect(200);

    // Force a backup write by saving again
    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-04-23',
        projects: [{ name: '副本恢复', type: '平面' }, { name: '追加项目', type: '视频' }]
      })
      .expect(200);

    // Corrupt the main file
    await fs.writeFile(path.join(ctx.dataDir, 'schedules.json'), '{broken', 'utf8');

    // Reading should recover from .bak
    const response = await request(ctx.app).get('/api/schedules');
    expect(response.status).toBe(200);
    expect(response.body['2026-04-23']).toBeDefined();
    expect(response.body['2026-04-23'].length).toBeGreaterThanOrEqual(1);
  });

  it('enforces edit password and exposes share link after admin configuration', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({
        editPassword: 'editor-pass',
        shareEnabled: true,
        shareToken: 'share-demo'
      })
      .expect(200);

    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-04-24',
        projects: [{ name: '受保护项目', type: '直播' }]
      })
      .expect(401);

    await request(ctx.app)
      .post('/api/schedules')
      .set('x-edit-password', 'editor-pass')
      .send({
        date: '2026-04-24',
        projects: [{ name: '受保护项目', type: '直播' }]
      })
      .expect(200);

    const accessResponse = await request(ctx.app)
      .get('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .expect(200);

    expect(accessResponse.body.editPasswordEnabled).toBe(true);
    expect(accessResponse.body.shareEnabled).toBe(true);
  });

  // ── 模板 CRUD ──
  it('creates and lists project templates', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const createRes = await request(ctx.app)
      .post('/api/settings/templates')
      .send({ name: '视频模板', defaults: { type: '视频', location: '棚A' } });
    expect(createRes.status).toBe(200);
    expect(createRes.body.template.name).toBe('视频模板');

    const listRes = await request(ctx.app).get('/api/settings/templates');
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].name).toBe('视频模板');
  });

  it('deletes a project template', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const createRes = await request(ctx.app)
      .post('/api/settings/templates')
      .send({ name: '临时模板', defaults: { type: '视频' } });
    const templateId = createRes.body.template.id;

    const delRes = await request(ctx.app).delete(`/api/settings/templates/${templateId}`);
    expect(delRes.status).toBe(200);

    const listRes = await request(ctx.app).get('/api/settings/templates');
    expect(listRes.body).toHaveLength(0);
  });

  // ── 访问控制 ──
  it('rejects schedule mutation without edit password when enabled', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: 'secret123' })
      .expect(200);

    const access = await request(ctx.app)
      .get('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .expect(200);
    expect(access.body.editPasswordEnabled).toBe(true);

    const res = await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-06-20', projects: [{ name: '测试', type: '视频' }] });
    expect(res.status).toBe(401);
  });

  it('allows schedule mutation with correct edit password', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: 'secret123' })
      .expect(200);

    const res = await request(ctx.app)
      .post('/api/schedules')
      .set('x-edit-password', 'secret123')
      .send({ date: '2026-06-20', projects: [{ name: '测试项目', type: '视频' }] });
    expect(res.status).toBe(200);
  });

  it('allows creating and moving projects without edit-password confirmation while protecting other mutations', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: 'secret123' })
      .expect(200);

    const created = await request(ctx.app)
      .post('/api/schedules/projects')
      .send({
        date: '2026-06-21',
        project: { name: '免密新增项目', type: '视频', status: '已确认' }
      })
      .expect(200);
    expect(created.body.project.name).toBe('免密新增项目');
    expect(created.body.project.id).toMatch(/^project_/);

    await request(ctx.app)
      .post('/api/schedules/batch')
      .send({
        action: 'move',
        projectIds: [created.body.project.id],
        params: { targetDate: '2026-06-22' }
      })
      .expect(200);

    const schedules = await request(ctx.app).get('/api/schedules').expect(200);
    expect(schedules.body['2026-06-21']).toBeUndefined();
    expect(schedules.body['2026-06-22'][0].id).toBe(created.body.project.id);

    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-06-22', projects: [{ ...created.body.project, name: '未授权编辑' }] })
      .expect(401);

    await request(ctx.app)
      .post('/api/schedules/batch')
      .send({ action: 'delete', projectIds: [created.body.project.id] })
      .expect(401);
  });

  // ── 版本信息 ──
  it('returns version information', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const res = await request(ctx.app).get('/api/version');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('version');
  });

  // ── 多项目排期 ──
  it('handles multiple projects on the same date', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-06-20',
        projects: [
          { name: '项目A', type: '视频' },
          { name: '项目B', type: '平面' },
          { name: '项目C', type: '直播' }
        ]
      });

    const res = await request(ctx.app).get('/api/schedules');
    expect(res.body['2026-06-20']).toHaveLength(3);
  });

  // ── 删除排期 ──
  it('deletes a schedule date', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-06-21', projects: [{ name: '待删除', type: '视频' }] });

    const delRes = await request(ctx.app).delete('/api/schedules/2026-06-21');
    expect(delRes.status).toBe(200);

    const getRes = await request(ctx.app).get('/api/schedules');
    expect(getRes.body['2026-06-21']).toBeUndefined();
  });

  // ── 设置保存与读取 ──
  it('saves and retrieves custom settings', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings')
      .send({
        commonLocations: ['棚A', '棚B', '外景'],
        roleCategories: [
          { key: 'director', label: '导演', type: 'checkbox', optionsKey: 'commonDirectors' }
        ]
      });

    const res = await request(ctx.app).get('/api/settings');
    expect(res.body.commonLocations).toEqual(['棚A', '棚B', '外景']);
    expect(res.body.roleCategories).toHaveLength(1);
  });

  // ── Webhook 模板预设 ──
  it('returns webhook template presets', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const res = await request(ctx.app)
      .get('/api/webhook/templates')
      .set('x-admin-password', 'admin-test');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('daily');
    expect(res.body).toHaveProperty('weekly');
  });

  // ── 管理员诊断包含计数 ──
  it('keeps public health minimal and exposes counts only in administrator diagnostics', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-06-20', projects: [{ name: 'P1', type: '视频' }] })
      .expect(200);
    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-06-21', projects: [{ name: 'P2', type: '平面' }] })
      .expect(200);

    const health = await request(ctx.app).get('/api/health').expect(200);
    expect(health.body.schedulesCount).toBeUndefined();

    await request(ctx.app).get('/api/admin/diagnostics').expect(401);
    const diagnostics = await request(ctx.app)
      .get('/api/admin/diagnostics')
      .set('x-admin-password', 'admin-test')
      .expect(200);
    expect(diagnostics.body.data.schedulesCount).toBe(2);
    expect(diagnostics.body.database.quickCheck).toBe('ok');
    expect(diagnostics.body.storage.data.path).toBe(ctx.dataDir);
    expect(diagnostics.body.backups.retentionCount).toBeGreaterThan(0);
  });

  it('reports readiness without exposing storage paths', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const ready = await request(ctx.app).get('/api/ready').expect(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.checks).toEqual({
      database: 'ok',
      dataStorage: 'ok',
      backupStorage: 'ok'
    });
    expect(JSON.stringify(ready.body)).not.toContain(ctx.rootDir);
  });

  it('applies configurable history daily and age retention limits', async () => {
    const ctx = await createTempApp({ historyDailyLimit: 3, historyRetentionDays: 7 });
    cleanupTargets.push(ctx);
    ctx.store.db.prepare(
      'INSERT INTO history (ts, action, category) VALUES (?, ?, ?)'
    ).run('2020-01-01T00:00:00.000Z', '旧记录', 'system');

    for (let index = 0; index < 5; index += 1) {
      ctx.store.appendHistory({ action: `记录${index}`, category: 'system' });
    }

    const rows = ctx.store.readAllHistory();
    expect(rows).toHaveLength(3);
    expect(rows.some(row => row.action === '旧记录')).toBe(false);
  });

  // ── 操作历史 ──
  it('returns empty history initially', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const res = await request(ctx.app)
      .get('/api/history')
      .set('x-admin-password', 'admin-test');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  // ── 备份列表 ──
  it('creates backup and lists it', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/backup')
      .set('x-admin-password', 'admin-test')
      .expect(200);

    const res = await request(ctx.app)
      .get('/api/backups')
      .set('x-admin-password', 'admin-test');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(1);
  });

  // ── 空数据处理 ──
  it('handles empty schedule gracefully', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const res = await request(ctx.app).get('/api/schedules');
    expect(res.status).toBe(200);
    expect(typeof res.body).toBe('object');
  });

  // ── 非法日期 ──
  it('handles schedule with missing date field', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const res = await request(ctx.app)
      .post('/api/schedules')
      .send({ projects: [{ name: '无日期', type: '视频' }] });
    expect(res.status).toBe(400);
  });

  it('enforces API read-only mode while allowing an administrator to recover access', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/api-access')
      .set('x-admin-password', 'admin-test')
      .send({ apiReadOnly: true })
      .expect(200);

    const blocked = await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-08-29', projects: [{ name: '应被拦截' }] })
      .expect(403);
    expect(blocked.body).toMatchObject({
      code: 'API_READ_ONLY',
      error: 'API 只读模式已启用，不允许写入操作'
    });
    expect(blocked.body.hint).toContain('关闭只读模式');

    await request(ctx.app)
      .post('/api/schedules/projects')
      .send({ date: '2026-08-30', project: { name: '只读模式禁止免密新增' } })
      .expect(403);

    await request(ctx.app)
      .post('/api/schedules/batch')
      .send({ action: 'move', projectIds: ['project_missing'], params: { targetDate: '2026-08-30' } })
      .expect(403);

    await request(ctx.app)
      .post('/api/schedules')
      .set('x-admin-password', 'admin-test')
      .send({ date: '2026-08-29', projects: [{ name: '管理员写入' }] })
      .expect(200);
  });

  it('never exposes the webhook URL through public settings', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/webhook-config')
      .set('x-admin-password', 'admin-test')
      .send({ webhook: { enabled: true, platform: 'custom', url: 'https://example.invalid/secret-token' } })
      .expect(200);

    const publicSettings = await request(ctx.app).get('/api/settings').expect(200);
    expect(publicSettings.body.webhook.configured).toBe(true);
    expect(publicSettings.body.webhook.url).toBeUndefined();

    const privateSettings = await request(ctx.app)
      .get('/api/settings/webhook-config')
      .set('x-admin-password', 'admin-test')
      .expect(200);
    expect(privateSettings.body.url).toBe('https://example.invalid/secret-token');
  });

  it('never exposes access credentials or webhook URLs through public JSON export', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const settings = ctx.store.readSettings();
    ctx.store.writeSettings({
      ...settings,
      webhook: { enabled: true, url: 'https://secret.example/webhook' },
      access: { ...settings.access, shareToken: 'secret-share-token' }
    });

    const exported = await request(ctx.app).get('/api/export/json').expect(200);
    const serialized = JSON.stringify(exported.body);
    expect(exported.body.version).toBe(configModule.APP_VERSION);
    expect(exported.headers['content-disposition']).toContain("filename*=UTF-8''");
    expect(serialized).not.toContain('secret.example');
    expect(serialized).not.toContain('secret-share-token');
  });

  it('publishes an endpoint catalog that matches backup and diagnostics routes', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const response = await request(ctx.app).get('/api/endpoints').expect(200);
    const keys = new Set(response.body.endpoints.map(item => `${item.method} ${item.path}`));
    expect(keys).toContain('GET /api/ready');
    expect(keys).toContain('GET /api/admin/diagnostics');
    expect(keys).toContain('POST /api/backups/import');
    expect(keys).not.toContain('POST /api/backup/restore');
  });

  it('serves only the configured share path and validates its token', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ shareEnabled: true, sharePath: 'readonly-board', shareToken: 'share-secret' })
      .expect(200);

    const deniedPage = await request(ctx.app).get('/readonly-board').expect(403);
    expect(deniedPage.text).toContain('id="view-root"');
    expect(deniedPage.text).not.toContain('id="add-project"');

    const sharePage = await request(ctx.app).get('/readonly-board?token=share-secret').expect(200);
    expect(sharePage.text).toContain('/js/readonly.js');
    expect(sharePage.text).not.toContain('/js/main.js');
    await request(ctx.app).get('/canbox').expect(404);

    const deniedData = await request(ctx.app)
      .get('/api/share/bootstrap?path=readonly-board')
      .expect(403);
    expect(deniedData.body.code).toBe('SHARE_ACCESS_DENIED');

    const sharedData = await request(ctx.app)
      .get('/api/share/bootstrap?path=readonly-board&token=share-secret')
      .expect(200);
    expect(sharedData.body.version).toBe(configModule.APP_VERSION);
    expect(sharedData.body).toHaveProperty('schedules');
    expect(sharedData.body.settings).not.toHaveProperty('access');
    expect(sharedData.body.settings).not.toHaveProperty('webhook');
    expect(sharedData.body.settings).not.toHaveProperty('projectTemplates');
    expect(sharedData.headers['cache-control']).toContain('no-store');

    const rejectedWrite = await request(ctx.app)
      .post('/api/share/bootstrap?path=readonly-board&token=share-secret')
      .expect(405);
    expect(rejectedWrite.body.code).toBe('SHARE_READ_ONLY');
  });

  it('keeps configured credentials when unrelated access settings are saved', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({
        editPassword: 'stable-editor-password',
        shareEnabled: true,
        sharePath: 'team-board',
        shareToken: 'stable-secret'
      })
      .expect(200);

    const updated = await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ shareEnabled: true, sharePath: 'team-board' })
      .expect(200);

    expect(updated.body.access.shareUrl).toContain('/team-board?token=stable-secret');
    expect(updated.body.access.editPasswordEnabled).toBe(true);
    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: '' })
      .expect(200)
      .expect(({ body }) => expect(body.access.editPasswordEnabled).toBe(true));
    await request(ctx.app)
      .get('/api/share/bootstrap?path=team-board&token=stable-secret')
      .expect(200);
  });

  it('clears the edit password only through an explicit clear action', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: 'editor-password' })
      .expect(200)
      .expect(({ body }) => expect(body.access.editPasswordEnabled).toBe(true));

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ clearEditPassword: true })
      .expect(200)
      .expect(({ body }) => expect(body.access.editPasswordEnabled).toBe(false));

    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-09-08', projects: [{ name: '清除密码后可编辑', type: '平面' }] })
      .expect(200);
  });

  it('exports a checksummed backup with settings, schedules and history', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-08-30',
        projects: [{ name: '完整备份项目', type: '视频', oldExtension: { code: 351 } }]
      })
      .expect(200);

    await request(ctx.app).get('/api/backups/export').expect(401);
    const exported = await request(ctx.app)
      .get('/api/backups/export')
      .set('x-admin-password', 'admin-test')
      .expect(200);

    expect(exported.body.format).toBe('scheduling-tool-backup');
    expect(exported.body.backupFormatVersion).toBeGreaterThanOrEqual(2);
    expect(exported.body.manifest.schedulesCount).toBe(1);
    expect(exported.body.manifest.projectsCount).toBe(1);
    expect(exported.body.manifest.historyCount).toBeGreaterThan(0);
    expect(exported.body.manifest.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(exported.body.data.schedules[0].projects[0].legacyFields.oldExtension).toEqual({ code: 351 });
  });

  it('rejects tampered or future backups without changing existing data', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-08-31', projects: [{ name: '不能丢失的项目', type: '平面' }] })
      .expect(200);
    const exported = await request(ctx.app)
      .get('/api/backups/export')
      .set('x-admin-password', 'admin-test')
      .expect(200);

    const tampered = JSON.parse(JSON.stringify(exported.body));
    tampered.data.schedules[0].projects[0].name = '篡改内容';
    await request(ctx.app)
      .post('/api/backups/import')
      .set('x-admin-password', 'admin-test')
      .send({ backup: tampered })
      .expect(400);

    const future = JSON.parse(JSON.stringify(exported.body));
    future.backupFormatVersion = 999;
    await request(ctx.app)
      .post('/api/backups/inspect')
      .set('x-admin-password', 'admin-test')
      .send({ backup: future })
      .expect(400);

    const schedules = await request(ctx.app).get('/api/schedules').expect(200);
    expect(schedules.body['2026-08-31'][0].name).toBe('不能丢失的项目');
  });

  it('imports legacy backups atomically and preserves legacy project fields', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const legacyBackup = {
      version: '2.54',
      exportDate: '2026-06-01T00:00:00.000Z',
      settings: [{ commonLocations: ['旧影棚'] }],
      schedules: {
        '2026-06-02': [{
          name: '老版本项目',
          location: '旧影棚',
          type: '视频',
          retiredPluginData: { enabled: true }
        }]
      }
    };

    const inspected = await request(ctx.app)
      .post('/api/backups/inspect')
      .set('x-admin-password', 'admin-test')
      .send({ backup: legacyBackup })
      .expect(200);
    expect(inspected.body.backupFormatVersion).toBe(0);
    expect(inspected.body.warnings[0]).toContain('旧版备份');

    await request(ctx.app)
      .post('/api/backups/import')
      .set('x-admin-password', 'admin-test')
      .send({ backup: legacyBackup })
      .expect(200);

    const schedules = await request(ctx.app).get('/api/schedules').expect(200);
    const settings = await request(ctx.app).get('/api/settings').expect(200);
    expect(schedules.body['2026-06-02'][0].name).toBe('老版本项目');
    expect(schedules.body['2026-06-02'][0].legacyFields.retiredPluginData).toEqual({ enabled: true });
    expect(settings.body.commonLocations).toEqual(['旧影棚']);
  });

  it('keeps project IDs stable across rename and makes copied IDs unique', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const created = await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-09-01',
        projects: [{ name: '原名称', director: ['甲', '乙'], type: '视频' }]
      })
      .expect(200);
    const stableId = created.body.projects[0].id;
    expect(stableId).toMatch(/^project_/);
    expect(created.body.projects[0].director).toBe('甲、乙');

    const renamed = await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-09-01',
        projects: [{ ...created.body.projects[0], name: '新名称' }]
      })
      .expect(200);
    expect(renamed.body.projects[0].id).toBe(stableId);

    const copied = await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-09-02', projects: [renamed.body.projects[0]] })
      .expect(200);
    expect(copied.body.projects[0].id).not.toBe(stableId);
  });

  it('applies batch changes atomically using stable project IDs', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    const first = await request(ctx.app)
      .post('/api/schedules')
      .send({ date: '2026-09-03', projects: [{ name: '待移动' }, { name: '待删除' }] })
      .expect(200);
    const moveId = first.body.projects[0].id;
    const deleteId = first.body.projects[1].id;

    await request(ctx.app)
      .post('/api/schedules/batch')
      .send({ action: 'delete', projectIds: [deleteId] })
      .expect(200);
    await request(ctx.app)
      .post('/api/schedules/batch')
      .send({ action: 'move', projectIds: [moveId], params: { targetDate: '2026-09-04' } })
      .expect(200);

    const schedules = await request(ctx.app).get('/api/schedules').expect(200);
    expect(schedules.body['2026-09-03']).toBeUndefined();
    expect(schedules.body['2026-09-04'][0].id).toBe(moveId);
    expect(schedules.body['2026-09-04'][0].name).toBe('待移动');
  });

  it('detects personnel conflicts for arrays and mixed separators', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/schedules')
      .send({
        date: '2026-09-05',
        projects: [
          { name: '项目甲', director: ['张三', '李四'] },
          { name: '项目乙', director: '张三，王五' }
        ]
      })
      .expect(200);

    const conflicts = await request(ctx.app)
      .get('/api/schedules/conflicts?start=2026-09-05&end=2026-09-05')
      .expect(200);
    expect(conflicts.body.total).toBe(1);
    expect(conflicts.body.conflicts[0].person).toBe('张三');
    expect(conflicts.body.conflicts[0].projects).toEqual(['项目甲', '项目乙']);
  });

  it('snapshots an existing database before migrating missing project IDs', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-migration-'));
    const dataDir = path.join(rootDir, 'data');
    const backupDir = path.join(rootDir, 'backups');
    const initial = createApp({ backupPassword: 'admin-test', dataDir, backupDir });
    await initial.store.ensureBootstrapFiles();
    initial.store.db.prepare('INSERT OR REPLACE INTO schedules (date, id, data) VALUES (?, ?, ?)')
      .run('2026-09-06', 'legacy-schedule', JSON.stringify([{ name: '缺少ID的旧项目' }]));
    initial.store.db.prepare('DELETE FROM schema_migrations WHERE version = 4').run();
    initial.stop();

    const migrated = createApp({ backupPassword: 'admin-test', dataDir, backupDir });
    cleanupTargets.push({ rootDir, stop: migrated.stop });
    await migrated.store.ensureBootstrapFiles();

    const project = migrated.store.readScheduleByDate('2026-09-06').projects[0];
    expect(project.id).toMatch(/^project_/);
    const backupFolders = await fs.readdir(backupDir);
    expect(backupFolders.some(name => name.startsWith('before_migration_'))).toBe(true);
  });

  it('requires an explicitly configured strong administrator password at startup', () => {
    expect(() => validateRuntimeConfig({ backupPassword: '' })).toThrow('必须通过 BACKUP_PASSWORD');
    expect(() => validateRuntimeConfig({ backupPassword: 'too-short' })).toThrow('至少需要 12 个字符');
    expect(() => validateRuntimeConfig({ backupPassword: 'strong-admin-password' })).not.toThrow();
  });

  it('keeps CORS disabled by default and allows only configured origins', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);
    const defaultResponse = await request(ctx.app)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example')
      .expect(200);
    expect(defaultResponse.headers['access-control-allow-origin']).toBeUndefined();

    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-cors-'));
    const configured = createApp({
      backupPassword: 'admin-test',
      corsOrigins: ['https://allowed.example'],
      dataDir: path.join(rootDir, 'data'),
      backupDir: path.join(rootDir, 'backups')
    });
    cleanupTargets.push({ rootDir, stop: configured.stop });
    await configured.store.ensureBootstrapFiles();

    const denied = await request(configured.app)
      .get('/api/health')
      .set('Origin', 'https://untrusted.example')
      .expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    const allowed = await request(configured.app)
      .get('/api/health')
      .set('Origin', 'https://allowed.example')
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://allowed.example');
  });

  it('rejects weak edit passwords', async () => {
    const ctx = await createTempApp();
    cleanupTargets.push(ctx);

    await request(ctx.app)
      .post('/api/settings/access')
      .set('x-admin-password', 'admin-test')
      .send({ editPassword: 'short' })
      .expect(400);
  });

  it('redacts credentials and share tokens from request logs', () => {
    const sanitized = loggerModule.sanitizeRequest({
      url: '/readonly?token=share-secret&view=week',
      headers: {
        'x-admin-password': 'admin-secret',
        'x-edit-password': 'edit-secret',
        authorization: 'Bearer secret',
        cookie: 'session=secret',
        accept: 'application/json'
      },
      query: { token: 'share-secret', view: 'week' }
    });

    expect(sanitized.url).toBe('/readonly?token=%5BREDACTED%5D&view=week');
    expect(sanitized.headers['x-admin-password']).toBe('[REDACTED]');
    expect(sanitized.headers['x-edit-password']).toBe('[REDACTED]');
    expect(sanitized.headers.authorization).toBe('[REDACTED]');
    expect(sanitized.headers.cookie).toBe('[REDACTED]');
    expect(sanitized.headers.accept).toBe('application/json');
    expect(sanitized.query.token).toBe('[REDACTED]');
    expect(sanitized.query.view).toBe('week');
  });
});
