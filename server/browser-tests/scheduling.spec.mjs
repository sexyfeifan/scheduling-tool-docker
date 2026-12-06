import { test, expect } from '@playwright/test';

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

test('panoramic readonly view shows channels and node progress without exposing edit controls', async ({ page, request }) => {
  const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await request.post('/api/schedules/projects', { data: { date: day, project: { name: '全景制作项目', platforms: ['微博'], workflow: { schemaVersion: 1, owner: '负责人', nodes: [{ id: 'n1', title: '剪辑', status: 'done', dueDate: day }] } } } });
  await page.goto('/canbox'); await page.getByRole('button', { name: '全景', exact: true }).click();
  await expect(page.locator('.ro-panorama')).toBeVisible(); await expect(page.locator('.ro-panorama')).toContainText('完成 1/1 个节点');
  await expect(page.locator('.ro-panorama img[src$="weibo.png"]')).not.toHaveCount(0);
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
