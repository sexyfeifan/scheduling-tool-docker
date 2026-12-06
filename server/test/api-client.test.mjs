import fs from 'fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

const apiModulePath = new URL('../../client/js/modules/api.js', import.meta.url);
const apiModuleSource = await fs.readFile(apiModulePath, 'utf8');
const { createApiClient } = await import(`data:text/javascript;base64,${Buffer.from(apiModuleSource).toString('base64')}`);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browser API client', () => {
  it('checks the settings revision captured on read and permits a form’s frozen revision', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ settingsRevision: 7 }), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock); const client = createApiClient({});
    await client.getSettings(); await client.saveSettings({ commonLocations: ['甲'] });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).expectedRevision).toBe(7);
    await client.saveSettings({ expectedRevision: 3 });
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).expectedRevision).toBe(3);
  });
  it('does not roll back a restored dataset epoch when an old read completes late', async () => {
    let resolve;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { resolve = r; })));
    const changed = vi.fn(); const client = createApiClient({ onDataEpochChange: changed });
    client.rememberDataEpoch('before'); const pending = client.getSchedules();
    client.rememberDataEpoch('restored');
    resolve(new Response('{}', { headers: { 'content-type': 'application/json', 'x-data-epoch': 'before' } }));
    await pending; expect(client.getDataEpoch()).toBe('restored'); expect(changed).toHaveBeenCalledTimes(1);
  });
  it('previews old backup paths via the authenticated API without forwarding credentials to arbitrary URLs', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { schedules: [] } }), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createApiClient({ getAdminPassword: () => 'test-admin' });
    await client.fetchBackupPayload('/backups/backup_test/backup.json');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/backups/backup_test/backup.json');
    expect(fetchMock.mock.calls[0][1].headers['x-admin-password']).toBe('test-admin');
    await expect(client.fetchBackupPayload('https://example.invalid/backup.json')).rejects.toThrow('路径');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('submits personnel maintenance as an intent rather than uploading an entire historical schedule', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ affectedProjects: 400, schedules: { '2026-12-05': [{ id: 'p', director: '乙' }] } }), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createApiClient({});
    const operation = { action: 'rename', source: { name: '甲', roleKey: 'director' }, target: { name: '乙' } };
    await client.maintainPersonnel(operation);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/schedules/personnel');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(operation);
    expect(client.getScheduleSnapshot('2026-12-05')).toEqual([{ id: 'p', director: '乙' }]);
  });
  it('does not replace a live event snapshot with an older pending response', async () => {
    let resolveRead;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { resolveRead = resolve; })));
    const client = createApiClient({});
    const pending = client.getSchedules();
    const fresh = [{ id: 'project_live', name: '实时更新' }];
    client.rememberSchedule('2026-12-01', fresh);
    resolveRead(new Response(JSON.stringify({ '2026-12-01': [] }), { headers: { 'content-type': 'application/json' } }));
    await pending;
    expect(client.getScheduleSnapshot('2026-12-01')).toEqual(fresh);
  });

  it('uses the caller snapshot even after a background range refresh', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ projects: [] }), { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createApiClient({});
    client.rememberSchedule('2026-12-01', [{ id: 'new_server_project' }]);
    await client.saveSchedule({ date: '2026-12-01', projects: [], expectedProjects: [] });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).expectedProjects).toEqual([]);
  });

  it('keeps immutable fetched snapshots on day writes and carries structured conflicts', async () => {
    const original = [{ id: 'project_1', name: '原项目' }];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ '2026-10-07': original }), { headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'SCHEDULE_CONFLICT', message: '数据已变化' }), { status: 409, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createApiClient({ baseUrl: '/api' });
    const schedules = await client.getSchedules();
    schedules['2026-10-07'][0].name = '修改后';
    await expect(client.saveSchedule({ date: '2026-10-07', projects: schedules['2026-10-07'] }))
      .rejects.toMatchObject({ status: 409, code: 'SCHEDULE_CONFLICT' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ expectedProjects: original });
  });

  it('surfaces structured API read-only errors instead of a generic request failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: 'API 只读模式已启用，不允许写入操作',
      code: 'API_READ_ONLY',
      hint: '请在管理后台 → API 管理 中关闭只读模式'
    }), {
      status: 403,
      headers: { 'content-type': 'application/json' }
    })));

    const client = createApiClient({ baseUrl: '/api' });
    await expect(client.saveSchedule({ date: '2026-08-30', projects: [] })).rejects.toMatchObject({
      status: 403,
      code: 'API_READ_ONLY',
      hint: '请在管理后台 → API 管理 中关闭只读模式',
      message: 'API 只读模式已启用，不允许写入操作；请在管理后台 → API 管理 中关闭只读模式'
    });
  });

  it('sends drag moves through the atomic batch endpoint', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, affected: 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetchMock);

    const client = createApiClient({ baseUrl: '/api' });
    await client.batchSchedules({
      action: 'move',
      projectIds: ['project_1'],
      params: { targetDate: '2026-08-31' }
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/schedules/batch');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: 'move',
      projectIds: ['project_1'],
      params: { targetDate: '2026-08-31' }
    });
  });

  it('uses the append-only endpoint for creating a project', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      date: '2026-08-31',
      project: { id: 'project_created', name: '新增项目' },
      projects: [{ id: 'project_created', name: '新增项目' }]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetchMock);

    const client = createApiClient({ baseUrl: '/api' });
    await client.createScheduleProject({
      date: '2026-08-31',
      project: { name: '新增项目' }
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/schedules/projects');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
  });
});
