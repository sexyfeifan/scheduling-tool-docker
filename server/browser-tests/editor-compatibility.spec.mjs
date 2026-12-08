import { expect, test } from './fixtures.mjs';

test.use({ serviceWorkers: 'block' });

const admin = { 'x-admin-password': 'browser-test-password' };
function dayWithOffset(offset = 0) {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

async function restore(request, schedules) {
  const roleCategories = [
    { key: 'director', label: '导演', type: 'checkbox', optionsKey: 'commonDirectors' },
    { key: 'makeup', label: '化妆 <特效> & 造型', type: 'checkbox' }
  ];
  const response = await request.post('/api/backups/import', {
    headers: admin,
    data: { backup: { settings: {
      access: { shareEnabled: true, sharePath: 'canbox', shareToken: '', editPasswordHash: '' },
      roleCategories, commonDirectors: ['现场甲'], customRoleOptions: { makeup: ['妆造甲', '妆造乙'] }
    }, schedules, history: [] } }
  });
  expect(response.ok()).toBe(true);
}

function card(page, projectId) {
  return page.locator(`.project-card[data-project-id="${projectId}"]:visible`).first();
}

async function openCopy(page, projectId) {
  const source = card(page, projectId);
  await source.locator('summary').click();
  await source.locator('.copy-btn').click();
  await expect(page.locator('#copy-modal')).toBeVisible();
  await page.locator('.copy-date-option:not(.selected)').first().click();
}

function viewButton(page, isMobile, view) {
  return page.locator(isMobile ? `.mobile-bar-btn[data-view="${view}"]` : `#view-${view}`);
}

async function projects(request) {
  return (await request.get('/api/schedules')).json();
}

test('updates active day, month and personnel views from concurrent changes and keeps card actions bound to ID', async ({ page, request, isMobile }) => {
  const date = dayWithOffset();
  await restore(request, { [date]: [
    { id: 'card-a', name: '项目 A', director: '现场甲' },
    { id: 'card-b', name: '项目 B', director: '现场甲' },
    { id: 'card-c', name: '项目 C', director: '现场甲' }
  ] });
  const events = page.waitForResponse(response => new URL(response.url()).pathname === '/events');
  await page.goto('/');
  await events;
  await viewButton(page, isMobile, 'day').click();
  const active = page.locator('#day-view-content');
  await expect(active.locator('.project-card')).toHaveCount(3);
  expect((await request.post('/api/schedules/batch', { data: { action: 'delete', projectIds: ['card-a'] } })).ok()).toBe(true);
  await expect(active.locator('.project-card')).toHaveCount(2);
  const second = active.locator('[data-project-id="card-b"]');
  await second.click();
  await expect(page.locator('#project-name')).toHaveValue('项目 B');
  await page.keyboard.press('Escape');

  await viewButton(page, isMobile, 'month').click();
  const month = page.locator(`#month-view-grid .month-cell[data-date="${date}"]`);
  await expect(month).toContainText('项目 B');
  expect((await request.post('/api/schedules/batch', { data: { action: 'delete', projectIds: ['card-b'] } })).ok()).toBe(true);
  await expect(month).not.toContainText('项目 B');

  await viewButton(page, isMobile, 'personnel').click();
  const personnel = page.locator('#personnel-view-table');
  await expect(personnel).toContainText('项目 C');
  expect((await request.post('/api/schedules/projects', { data: { date, project: { name: '项目 D', director: '现场甲' } } })).ok()).toBe(true);
  await expect(personnel).toContainText('项目 D');
});

test('preserves every untouched historical value when renaming, then updates the explicitly selected role', async ({ page, request }) => {
  const date = dayWithOffset();
  const workflow = { schemaVersion: 1, owner: '流程负责人', nodes: [{ id: 'done', name: '旧节点', status: 'done', extension: { retained: 1 } }] };
  await restore(request, { [date]: [{
    id: 'legacy-card', name: '旧项目原名', director: ['历史甲', '历史乙'], status: '延期',
    startTime: '9:15', orientations: ['横向', 'portrait'], platforms: ['旧渠道'],
    customFields: { makeup: ['妆造乙', '妆造甲'], retired: { remains: [3, 2, 1] } },
    endTime: '18:30', workflow,
    legacyFields: { sample: ['扩展', null], endTime: '17:00', workflow: { owner: '旧格式负责人' } }
  }] });
  const before = (await projects(request))[date][0];

  await page.goto('/');
  const legacyCard = card(page, 'legacy-card');
  await expect(legacyCard).not.toContainText('流程负责人');
  await legacyCard.click();
  await expect(page.locator('#project-form').getByRole('heading', { name: /制作流程/ })).toHaveCount(0);
  await expect(page.locator('#project-end-time')).toHaveCount(0);
  await expect(page.locator('#project-role-director .active')).toHaveCount(2);
  await expect(page.locator('#project-status')).toHaveValue('延期');
  await expect(page.locator('#project-orientation-options .active')).toHaveCount(2);
  expect((await request.post('/api/settings', { data: { commonDirectors: ['历史乙', '历史甲', '现场甲'] } })).ok()).toBe(true);
  await expect(page.locator('#project-role-director .active')).toHaveText(['历史乙', '历史甲']);
  await page.locator('#project-name').fill('只改名称');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible();
  expect((await projects(request))[date][0]).toEqual({ ...before, name: '只改名称' });
  const exported = await (await request.get('/api/backups/export', { headers: admin })).json();
  expect(exported.data.schedules[0].projects[0]).toEqual({ ...before, name: '只改名称' });

  await card(page, 'legacy-card').click();
  await page.locator('#project-role-makeup').getByRole('button', { name: '妆造乙' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible();
  expect((await projects(request))[date][0]).toEqual({
    ...before, name: '只改名称', customFields: { ...before.customFields, makeup: '妆造甲' }
  });

  await page.locator('#add-project').click();
  await page.locator('#project-name').fill('新建拍摄排期');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible();
  const added = Object.values(await projects(request)).flat().find(project => project.name === '新建拍摄排期');
  expect(added).toBeDefined();
  expect(added).not.toHaveProperty('workflow');
  expect(added).not.toHaveProperty('endTime');
});

for (const disconnected of [false, true]) {
  test(`rejects a copy draft that predates restoration (${disconnected ? 'missed events' : 'connected'})`, async ({ page, request }) => {
    const date = dayWithOffset();
    await restore(request, { [date]: [{ id: 'old-copy', name: '恢复前资料' }] });
    if (disconnected) await page.route('**/events', route => route.abort());
    await page.goto('/');
    await openCopy(page, 'old-copy');
    await restore(request, {});
    if (disconnected) {
      const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/schedules/dates');
      await page.locator('#confirm-copy').click();
      expect((await response).status()).toBe(409);
    }
    await expect(page.locator('#copy-draft-status')).toContainText('数据已恢复');
    await expect(page.locator('#copy-project-name')).toHaveText('恢复前资料');
    await expect(page.locator('#confirm-copy')).toBeDisabled();
    expect(await projects(request)).toEqual({});
    await page.locator('#cancel-copy').click();

    await page.unroute('**/events');
    await restore(request, { [date]: [{ id: 'new-copy', name: '恢复后资料' }] });
    await page.reload();
    await openCopy(page, 'new-copy');
    await page.locator('#confirm-copy').click();
    await expect(page.locator('#copy-modal')).not.toBeVisible();
    expect(Object.values(await projects(request)).flat().map(project => project.name)).toEqual(['恢复后资料', '恢复后资料']);
  });
}

test('renders group labels and statuses literally and disables stale group submissions', async ({ page, request }) => {
  const date = dayWithOffset(), next = dayWithOffset(1);
  const sample = {
    [date]: [{ id: 'group-origin', name: '同名日程', customFields: { makeup: '妆造甲' } }],
    [next]: [{ id: 'group-related', name: '同名日程', status: '延期 <待定> & 已告知', customFields: { makeup: '妆造甲' } }]
  };
  await restore(request, sample);
  await page.goto('/');
  await card(page, 'group-origin').click();
  await expect(page.locator('#project-group-list')).toContainText('延期 <待定> & 已告知');
  await page.locator('#project-role-makeup').getByRole('button', { name: '妆造乙' }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#sync-modal')).toBeVisible();
  await expect(page.locator('#sync-changes')).toContainText('化妆 <特效> & 造型');
  await expect(page.locator('#sync-targets')).toContainText('延期 <待定> & 已告知');
  await restore(request, sample);
  await expect(page.locator('#sync-draft-status')).toContainText('数据已恢复');
  await expect(page.locator('#sync-all')).toBeDisabled();
  await expect(page.locator('#sync-selected')).toBeDisabled();
  expect((await projects(request))[next][0].customFields.makeup).toBe('妆造甲');
});

test('closes both the mobile move sheet and its overlay on every dismissal path', async ({ page, request, isMobile }) => {
  test.skip(!isMobile, 'The long-press control is for touch layouts.');
  await restore(request, { [dayWithOffset()]: [{ id: 'cancel-move', name: '手机移动项目' }] });
  await page.goto('/');
  const source = card(page, 'cancel-move');
  const sheet = page.locator('#mobile-move-sheet');
  const overlay = page.locator('.mobile-move-overlay');
  const open = async () => {
    await source.dispatchEvent('touchstart');
    await expect(sheet).toBeVisible();
    await source.dispatchEvent('touchend');
  };

  await open();
  await sheet.getByRole('button', { name: '取消' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(overlay).toHaveCount(0);
  await source.tap();
  await expect(page.locator('#project-modal')).toBeVisible();
  await page.keyboard.press('Escape');

  await open();
  await overlay.click({ position: { x: 5, y: 5 } });
  await expect(overlay).toHaveCount(0);

  await page.route('**/api/schedules/batch', route => route.fulfill({ status: 409, json: { message: '目标日期已满' } }));
  await open();
  await sheet.locator('button:enabled').first().click();
  await expect(page.locator('#toast-container')).toContainText('目标日期已满');
  await expect(overlay).toHaveCount(0);
  await page.unroute('**/api/schedules/batch');

  await open();
  await sheet.locator('button:enabled').first().click();
  await expect(page.locator('#toast-container')).toContainText('项目已移动');
  await expect(overlay).toHaveCount(0);
});

test('orders historical clock formats by minutes in the share day view', async ({ page, request }) => {
  const date = dayWithOffset();
  await restore(request, { [date]: [
    { id: 'time-10', name: '十点', startTime: '10:00' },
    { id: 'time-9', name: '九点十五', startTime: '9:15' },
    { id: 'time-8', name: '八点整', startTime: '08:00' },
    { id: 'time-empty', name: '未排时间' }
  ] });
  await page.goto('/canbox');
  await page.locator('button[data-view="day"]').click();
  await expect(page.locator('.ro-card .ro-card-title')).toHaveText(['八点整', '九点十五', '十点', '未排时间']);
  await expect(page.locator('.ro-card .ro-card-time')).toHaveText(['08:00', '9:15', '10:00']);
});
