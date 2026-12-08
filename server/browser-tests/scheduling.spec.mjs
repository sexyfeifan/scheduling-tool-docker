import { test, expect } from './fixtures.mjs';

test.beforeEach(async ({ request }) => {
  await request.post('/api/settings', { data: { commonDirectors: ['测试甲', '测试乙'] } });
  await request.post('/api/settings/access', { headers: { 'x-admin-password': 'browser-test-password' }, data: { shareEnabled: true, sharePath: 'canbox' } });
});

test('historical personnel and local icons survive an actual edit', async ({ page, request }) => {
  const date = new Date(); const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const name = `浏览器验证_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date: key, project: { name, director: '测试甲、测试乙、历史人员', platforms: ['微博'], orientations: ['横屏'] } } });
  await page.goto('/');
  await page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first().click();
  await expect(page.locator('#project-role-director .active')).toHaveCount(3);
  await expect(page.locator('#project-platform-options img')).not.toHaveCount(0);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible();
  const all = await (await request.get('/api/schedules')).json();
  expect(all[key].find(item => item.name === name).director).toBe('测试甲、测试乙、历史人员');
});

test('public read-only workspace exports without any edit entry', async ({ page }) => {
  await page.goto('/canbox');
  await expect(page.locator('#add-project')).toHaveCount(0);
  await expect(page.locator('#admin-btn')).toHaveCount(0);
  await page.getByRole('button', { name: '导出', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#image-pages-preview img')).not.toHaveCount(0);
  expect(await page.locator('#image-pages-preview img').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
});

test('panoramic readonly view shows and exports shooting dates and channels, ignoring legacy workflow data', async ({ page, request }) => {
  const day = today();
  const name = `全景拍摄排期_${Date.now()}`;
  const owner = `历史流程负责人_${name}`;
  const workflow = { schemaVersion: 1, owner, dueDate: day, nodes: [{ id: 'n1', title: '历史制作节点', status: 'doing', dueDate: day }] };
  const previousMonth = new Date();
  previousMonth.setDate(0);
  const previousDay = `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, '0')}-${previousMonth.getDate()}`;
  for (const [date, title] of [[day, name], [previousDay, name + '_上月']]) {
    const created = await request.post('/api/schedules/projects', { data: { date, project: { name: title, platforms: ['微博'], workflow } } });
    expect(created.ok()).toBe(true);
  }
  await page.goto('/canbox');
  const card = page.locator('.ro-card').filter({ hasText: name }).first();
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('制作节点');
  await page.getByRole('button', { name: '全景', exact: true }).click();
  const search = page.locator('#schedule-search');
  await search.fill(owner);
  await expect(page.locator('.ro-empty')).toContainText('当前月份没有符合筛选条件的项目');
  await search.fill(name);
  await expect(page.locator('.ro-panorama-title')).toHaveCount(1);
  await expect(page.locator('.ro-panorama-title')).toHaveText(name);
  await expect(page.locator('.ro-panorama')).toContainText('拍摄排期');
  await expect(page.locator('.ro-panorama')).not.toContainText('制作节点');
  await expect(page.locator('.ro-panorama img[src$="weibo.png"]')).not.toHaveCount(0);
  await page.locator('.ro-panorama-title').click();
  await expect(page.locator('#detail-title')).toHaveText(name);
  await expect(page.locator('#detail-content')).toContainText('微博');
  await expect(page.locator('#detail-content')).not.toContainText(owner);
  await expect(page.locator('#detail-content')).not.toContainText('历史制作节点');
  await page.locator('#detail-close').click();
  await expect(page.locator('#project-form')).toHaveCount(0);
  const fullWidth = await page.locator('.ro-panorama-scroll').evaluate(element => element.scrollWidth);
  await page.getByRole('button', { name: '导出', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.locator('#image-pages-preview img').first().evaluate(img => img.naturalWidth)).toBeGreaterThanOrEqual(Math.min(fullWidth, 4096));
});

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

for (const time of ['09:15', '9:15']) test(`preserves historical minute time ${time} during an unrelated edit`, async ({ page, request }) => {
  const date = today(), name = `分钟时间_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date, project: { name, startTime: time, endTime: '11:45' } } });
  await page.goto('/');
  await page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first().click();
  await expect(page.locator('#project-start-time')).toHaveValue('09:15');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible();
  const all = await (await request.get('/api/schedules')).json();
  expect(all[date].find(project => project.name === name).startTime).toBe(time);
  expect(all[date].find(project => project.name === name).endTime).toBe('11:45');
});

test('clears old undo and preserves an open draft when another page restores a backup', async ({ page, request }) => {
  const date = today(), name = `恢复撤销_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date, project: { name } } });
  await page.goto('/');
  await page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first().click();
  await page.locator('#project-name').fill(name + '_编辑');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).not.toBeVisible(); await expect(page.locator('#undo-action')).toBeEnabled();
  const backup = await (await request.get('/api/backups/export', { headers: { 'x-admin-password': 'browser-test-password' } })).json();
  await page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first().click();
  await page.locator('#project-name').fill('恢复期间的未保存草稿');
  await request.post('/api/backups/import', { headers: { 'x-admin-password': 'browser-test-password' }, data: { backup } });
  await expect(page.locator('#undo-action')).toBeDisabled();
  await expect(page.locator('#project-save-status')).toContainText('数据已恢复');
  await expect(page.locator('#project-name')).toHaveValue('恢复期间的未保存草稿');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('#project-modal')).toBeVisible();
  const all = await (await request.get('/api/schedules')).json();
  expect(all[date].some(project => project.name === '恢复期间的未保存草稿')).toBe(false);
});

for (const view of ['/', '/canbox']) test(`reloads changes missed during event reconnection at ${view}`, async ({ page, request }) => {
  const eventPath = view === '/' ? '/events' : '/api/share/events';
  const ready = page.waitForResponse(response => new URL(response.url()).pathname === eventPath);
  await page.goto(view); await ready;
  await request.post('/__test/disconnect-events');
  const name = `重连补拉_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name } } });
  const selector = view === '/' ? '.project-card' : '.ro-card';
  await expect(page.locator(selector).filter({ hasText: name }).filter({ visible: true }).first()).toBeVisible({ timeout: 15000 });
});

test('opens the first settings panel on unlock and after reopening from another tab', async ({ page }) => {
  await page.goto('/');
  const modal = page.locator('#admin-modal');
  const panel = modal.locator('#admin-tab-settings');
  async function expectSettings() {
    await expect(modal.locator('.admin-tab-btn.active')).toHaveAttribute('data-tab', 'settings');
    await expect(modal.locator('.admin-tab-panel:visible')).toHaveCount(1);
    await expect(panel.getByRole('heading', { name: '常用项管理' })).toBeInViewport();
    await expect(panel.locator('.role-options-textarea').first()).toBeVisible();
  }
  await page.locator('#admin-btn').click();
  await modal.locator('#admin-password-input').fill('browser-test-password');
  await modal.locator('#admin-password-input').press('Enter');
  await expectSettings();

  await modal.locator('[data-tab="backup"]').click();
  await expect(modal.locator('#admin-tab-backup')).toBeVisible();
  await modal.locator('#close-admin-modal').click();
  await expect(modal).toBeHidden();
  await page.locator('#admin-btn').click();
  await expectSettings();

  await modal.locator('[data-tab="access"]').click();
  await expect(modal.getByRole('heading', { name: '编辑权限' })).toBeVisible();
  await expect(modal.locator('#share-path-setting, #copy-share-link, #save-access-settings')).toHaveCount(0);
});

test('keeps a settings draft visible and rejects its stale save after another editor changes settings', async ({ page, context }) => {
  const second = await context.newPage();
  for (const target of [page, second]) {
    await target.goto('/'); await target.locator('#admin-btn').click();
    await target.locator('#admin-password-input').fill('browser-test-password');
    await target.locator('#confirm-admin-password').click();
    await expect(target.locator('#admin-unlocked-content')).toBeVisible();
  }
  const firstOptions = page.locator('.role-options-textarea').nth(1);
  const staleOptions = second.locator('.role-options-textarea').nth(1);
  await firstOptions.fill('页面甲新增人员'); await staleOptions.fill('页面乙未保存草稿');
  await page.locator('#save-settings').click();
  await expect(second.locator('#settings-sync-status')).toContainText('其他页面更新');
  await expect(staleOptions).toHaveValue('页面乙未保存草稿');
  await second.locator('#save-settings').click();
  await expect(second.locator('#settings-sync-status')).toContainText('草稿仍保留');
  await expect(staleOptions).toHaveValue('页面乙未保存草稿');
  await second.locator('#reload-settings').click();
  await expect(second.locator('.role-options-textarea').nth(1)).toHaveValue('页面甲新增人员');
});
