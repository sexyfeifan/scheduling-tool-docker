import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, test } from './fixtures.mjs';

const run = promisify(execFile);
const admin = { 'x-admin-password': 'browser-test-password' };
const shootingDate = '2026-12-09';

test('copies and reads the current workspace through the AI guide with sharing disabled', async ({ page, context, request, isMobile }, testInfo) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const original = await (await request.get('/api/settings/access', { headers: admin })).json();
  let projectId;
  try {
    const change = await request.post('/api/settings/access', {
      headers: admin, data: { shareEnabled: false }
    });
    expect(change.ok()).toBe(true);
    expect((await change.json()).access.shareEnabled).toBe(false);
    const create = await request.post('/api/schedules/projects', {
      data: {
        date: shootingDate,
        project: {
          name: '隔离 AI 排期', director: '隔离导演', platforms: ['微博'], startTime: '09:30',
          legacyFields: { privateExample: '历史扩展值' }
        }
      }
    });
    expect(create.ok()).toBe(true);
    projectId = (await create.json()).project.id;

    await page.goto('/');
    await page.locator(isMobile ? '#mobile-bar-more' : '#toolbar-more summary').click();
    const link = page.getByRole('link', { name: 'AI 读取指南', exact: true });
    await expect(link).toHaveAttribute('href', '/ai/guide');
    await link.click();
    await expect(page.getByRole('heading', { name: 'AI 读取指南', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: /分享路径|分享令牌/ })).toHaveCount(0);
    await page.getByRole('button', { name: '复制完整提示词' }).click();
    await expect(page.locator('#ai-prompt-feedback')).toHaveText('已复制。');
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    expect(prompt).toContain('/api/ai/schedule');
    expect(prompt).not.toMatch(/\/api\/share\/|SCHEDULING_SHARE_TOKEN/);

    await page.getByRole('button', { name: '复制命令' }).click();
    await expect(page.locator('#ai-command-feedback')).toHaveText('已复制。');
    const command = await page.evaluate(() => navigator.clipboard.readText());
    expect(command).toContain('curl --fail');
    expect(command).toContain('/api/ai/schedule');
    const cliDir = testInfo.outputPath('cli');
    await fs.mkdir(cliDir, { recursive: true });
    const { stdout: cliFile } = await run('sh', ['-c', command], {
      env: { ...process.env, TMPDIR: cliDir }
    });
    const cliSnapshot = JSON.parse(await fs.readFile(cliFile.trim(), 'utf8'));
    expect(cliSnapshot.schedules[shootingDate]).toContainEqual(expect.objectContaining({ id: projectId }));

    await page.getByRole('button', { name: '查看 JSON' }).click();
    await expect(page.locator('#ai-json')).toContainText('隔离 AI 排期');
    await expect(page.locator('#ai-json')).not.toContainText('历史扩展值');
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: '下载 JSON' }).click()
    ]);
    expect(download.suggestedFilename()).toBe('scheduling-readonly.json');
    const snapshot = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    expect(snapshot.timeZone).toBe('Asia/Shanghai');
    const record = snapshot.schedules[shootingDate].find(project => project.id === projectId);
    expect(record).toMatchObject({ name: '隔离 AI 排期', people: [{ role: '导演', name: '隔离导演' }] });
    expect(record).not.toHaveProperty('legacyFields');
  } finally {
    if (projectId) await request.post('/api/schedules/batch', { data: { action: 'delete', projectIds: [projectId] } });
    const { shareEnabled, sharePath: originalPath, shareToken: originalToken } = original;
    await request.post('/api/settings/access', {
      headers: admin, data: { shareEnabled, sharePath: originalPath, shareToken: originalToken }
    });
  }
});
