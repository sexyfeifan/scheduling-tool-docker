import { test, expect } from '@playwright/test';

test('previews a local legacy file, cancels safely, then restores through the same confirmation', async ({ page, request }) => {
  const name = '备份恢复验收项目';
  const file = {
    name: '罐头场通告排期_数据备份_2026-12-07.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      appVersion: '2.63', settings: {},
      schedules: [{ date: '2026-12-07', id: 'upload_day', dayNote: '历史备注', projects: [{ id: 'upload_project', name }] }]
    }))
  };
  const adminHeaders = { 'x-admin-password': 'browser-test-password' };
  const current = await request.get('/api/backups/export', { headers: adminHeaders });
  const original = await current.json();
  try {
    await page.goto('/');
    await page.locator('#admin-btn').click();
    await page.locator('#admin-password-input').fill('browser-test-password');
    await page.locator('#confirm-admin-password').click();
    await expect(page.locator('#admin-unlocked-content')).toBeVisible();
    const input = page.locator('#import-file');
    const preview = page.locator('#backup-preview-body');
    await input.setInputFiles(file);
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('2.63');
    await expect(preview).toContainText('2026-12-07');
    await expect(preview).toContainText('历史记录');
    await expect(preview).toContainText('未包含操作历史');
    await expect(preview).toContainText('旧格式无校验和');
    const canceled = page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().includes('/backups/uploads/'));
    await page.locator('#cancel-backup-restore').click();
    expect((await canceled).status()).toBe(204);
    await expect(preview).toBeHidden();

    await input.setInputFiles(file);
    await expect(preview).toBeVisible();
    const restored = page.waitForResponse(response => response.url().includes('/backups/uploads/') && response.url().endsWith('/restore'));
    await page.locator('#confirm-backup-restore').click();
    expect((await restored).status()).toBe(200);
    await expect(preview).toBeHidden();
    const backup = await request.get('/api/backups/export', { headers: adminHeaders });
    expect((await backup.json()).data.schedules[0]).toMatchObject({ dayNote: '历史备注', projects: [{ id: 'upload_project', name }] });
  } finally {
    const reset = await request.post('/api/backups/import', { headers: adminHeaders, data: { backup: original } });
    expect(reset.ok()).toBe(true);
  }
});
