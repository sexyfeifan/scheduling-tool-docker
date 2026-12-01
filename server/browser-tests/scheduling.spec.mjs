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
