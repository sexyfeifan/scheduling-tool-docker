import { expect, test } from './fixtures.mjs';
import { expectWeeklyExportPixels, observeWeeklyExport, seedWeeklyExportCards } from './weekly-export-check.mjs';

const dateKey = page => page.evaluate(() => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
});

async function addProject(page, request, name) {
  const response = await request.post('/api/schedules/projects', {
    data: { date: await dateKey(page), project: { name, platforms: ['微博'], orientations: ['竖屏'] } }
  });
  expect(response.ok()).toBe(true);
}

test('mobile WebKit opens the weekly PNG with the correct card colors and no white action pill', async ({ page, request }) => {
  // Other tests add cards in and around the current week. Use a dedicated
  // week so this case always exercises the single-image iOS save path.
  const exportDate = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 42);
    date.setHours(12, 0, 0, 0);
    return date.getTime();
  });
  await page.clock.setFixedTime(new Date(exportDate));
  const ids = await seedWeeklyExportCards(request, await dateKey(page));
  await page.goto('/');
  const colors = await observeWeeklyExport(page, ids, { reflowDuringCapture: true });
  await page.locator('#toolbar-more summary').click();
  await page.locator('#mobile-export-image').click();
  const button = page.locator('#download-image');
  await expect(button).toBeEnabled({ timeout: 20000 });
  const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 5000 }), button.click()]);
  await expect(popup.getByText('长按图片 → 保存到照片')).toBeVisible();
  await expectWeeklyExportPixels(page, popup.locator('img'), colors);
  await popup.close();
});

test('mobile WebKit keeps landscape navigation and read-only downloads usable', async ({ page, request }) => {
  await addProject(page, request, 'WebKit 横屏排期');
  const response = await request.post('/api/settings/access', {
    headers: { 'x-admin-password': 'browser-test-password' }, data: { shareEnabled: true, sharePath: 'canbox' }
  });
  expect(response.ok()).toBe(true);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/canbox');
  await page.getByRole('button', { name: '人', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '人员排期日期列宽' })).toBeVisible();
  await page.getByRole('button', { name: '周', exact: true }).click();
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const preview = page.getByRole('dialog');
  await expect(preview).toBeVisible({ timeout: 20000 });
  await expect(preview.getByRole('link', { name: /下载第 1 张/ })).toHaveAttribute('download', /\.png$/);
  await expect.poll(() => preview.locator('img').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(600);
});

test('mobile WebKit can open a card immediately after canceling its long-press move', async ({ page, request }) => {
  const name = 'WebKit 取消移动';
  await addProject(page, request, name);
  await page.goto('/');
  const card = page.locator('.project-card').filter({ hasText: name, visible: true }).first();
  await expect(card).toBeVisible();
  await card.evaluate(element => element.dispatchEvent(new Event('touchstart', { bubbles: true })));
  const sheet = page.locator('#mobile-move-sheet');
  await expect(sheet).toBeVisible();
  await card.evaluate(element => element.dispatchEvent(new Event('touchend', { bubbles: true })));
  await sheet.getByRole('button', { name: '取消', exact: true }).click();
  await expect(sheet).not.toBeVisible();
  await card.click({ timeout: 3000 });
  await expect(page.locator('#project-name')).toHaveValue(name);
});
