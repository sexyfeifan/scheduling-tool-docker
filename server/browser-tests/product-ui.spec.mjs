import { test, expect } from './fixtures.mjs';
import { expectWeeklyExportPixels, observeWeeklyExport, seedWeeklyExportCards } from './weekly-export-check.mjs';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
test.beforeEach(async ({ request }) => {
  await request.post('/api/settings/access', { headers: { 'x-admin-password': 'browser-test-password' }, data: { shareEnabled: true, sharePath: 'canbox' } });
});

test('personnel width preferences keep long names accessible and survive a reload', async ({ page, request }, info) => {
  const name = `长项目名称完整查看_${Date.now()}_用于验证人员日历列宽和详情展示`;
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name, director: '列宽验证人员' } } });
  await page.goto('/canbox'); await page.getByRole('button', { name: '人', exact: true }).click();
  const width = page.getByRole('combobox', { name: '人员排期日期列宽' });
  await width.selectOption('240');
  const cell = page.locator('.ro-personnel-row.header .ro-person-cell').nth(1);
  expect(await cell.evaluate(element => element.getBoundingClientRect().width)).toBe(240);
  const project = page.locator('.ro-person-tag').filter({ hasText: name }).first();
  await expect(project).toHaveAttribute('title', name); await project.click();
  await expect(page.locator('#detail-title')).toHaveText(name);
  await page.locator('#detail-close').click();
  await page.screenshot({ path: info.outputPath('personnel-wide.png'), fullPage: false });
  await page.reload(); await page.getByRole('button', { name: '人', exact: true }).click();
  await expect(width).toHaveValue('240');
  expect(await page.locator('.ro-personnel-scroll').evaluate(element => element.scrollWidth)).toBeGreaterThan(6000);
});

for (const [background, pixel] of [['rgb(234,217,221)', [234,217,221,255]], ['rgba(236,72,153,0.12)', [247,227,230,255]]]) test(`exports the exact card background ${background} without a white action capsule`, async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async background => {
    const { captureImagePages } = await import('/js/modules/exportImage.js');
    const sample = document.createElement('div'); sample.className = 'project-card'; sample.dataset.exportReview = 'true';
    sample.style.cssText = `width:320px;height:100px;background:${background};border:0;border-radius:0;padding:0;margin:0;`;
    const surface = document.createElement('div'); surface.style.backgroundColor = '#f8f8f0'; surface.appendChild(sample);
    sample.innerHTML = '<span class="transparent-review">文字</span><details class="card-more" open><summary>•••</summary><div class="card-menu">操作</div></details>';
    document.body.appendChild(surface);
    const original = window.html2canvas;
    let menuRemoved = false, transparent = false;
    window.html2canvas = (element, options) => original(element, { ...options, onclone(doc, target) {
      options.onclone?.(doc, target);
      const copy = doc.querySelector('.export-render-root [data-export-review]');
      menuRemoved = !copy.querySelector('.card-more, .card-menu');
      transparent = doc.defaultView.getComputedStyle(copy.querySelector('.transparent-review')).backgroundColor === 'rgba(0, 0, 0, 0)';
    } });
    try {
      const pages = await captureImagePages(sample, { scale: 1 });
      const image = new Image(); await new Promise(resolve => { image.onload = resolve; image.src = pages[0].url; });
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      return { pixel: [...context.getImageData(300, 80, 1, 1).data], menuRemoved, transparent };
    } finally { window.html2canvas = original; surface.remove(); }
  }, background);
  expect(result).toEqual({ pixel, menuRemoved: true, transparent: true });
});

test('toolbar menu stays above cards and the weekly export PNG matches their colors without a password prompt', async ({ page, request, isMobile }) => {
  const ids = await seedWeeklyExportCards(request, today());
  const prompts = []; page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss(); });
  await page.goto('/');
  const colors = await observeWeeklyExport(page, ids);
  await page.locator('#toolbar-more summary').click();
  expect(await page.locator('#heatmap-btn').evaluate(button => {
    const rect = button.getBoundingClientRect(); return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('#heatmap-btn') === button;
  })).toBe(true);
  if (isMobile) await page.locator('#mobile-export-image').click(); else await page.locator('#export-image').click();
  await expect(page.locator('#download-image')).toBeEnabled({ timeout: 20000 });
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#open-in-new-tab').click()]);
  await expectWeeklyExportPixels(page, popup.locator('img'), colors);
  await popup.close();
  expect(prompts).toEqual([]); await expect(page.locator('.export-render-root')).toHaveCount(0);
});

test('cards keep icons inside their borders and support keyboard editing', async ({ page, request }) => {
  const name = `卡片键盘验证_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name, platforms: ['微博', '抖音', 'B站', '视频号', '小红书'], orientations: ['横屏', '竖屏'] } } });
  await page.goto('/');
  const card = page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first();
  expect(await card.evaluate(element => {
    const boundary = element.getBoundingClientRect();
    return [...element.querySelectorAll('img[data-card-icon]')].every(image => { const box = image.getBoundingClientRect(); return box.width <= 20 && box.height <= 20 && box.left >= boundary.left && box.right <= boundary.right + 1; });
  })).toBe(true);
  await card.locator('.project-card-open').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#project-modal')).toBeVisible(); await expect(page.locator('#project-name')).toHaveValue(name);
});

test('card main action is a separate labelled button, not a nested interactive tree', async ({ page, request }) => {
  const name = `卡片无障碍结构_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name } } });
  await page.goto('/');
  const card = page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first();
  await expect(card).toBeVisible();
  expect(await card.getAttribute('role')).toBeNull();
  const open = card.locator(':scope > .project-card-open');
  await expect(open).toHaveAttribute('aria-label', new RegExp(name));
  await expect(open.locator('button, a, summary, [tabindex]')).toHaveCount(0);
  await open.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#project-modal')).toBeVisible();
  await expect(page.locator('#project-name')).toHaveValue(name);
});

test('moves a card and copies it through the visible controls without losing its ID or extension fields', async ({ page, request, isMobile }) => {
  const d = new Date(); const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const date = value => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  const sourceDate = isMobile ? today() : date(monday), name = `移动复制_${Date.now()}`;
  const workflow = { schemaVersion: 1, nodes: [{ id: 'historical-node', title: '旧制作节点', status: 'done' }] };
  const project = { name, endTime: '17:30', workflow, legacyFields: { retained: { value: 85 } } };
  const created = await (await request.post('/api/schedules/projects', { data: { date: sourceDate, project } })).json();
  // The initial fetch is followed by an SSE-open refresh. Wait for both
  // responses before a native drag so a bootstrap rerender cannot detach it.
  const firstSseRefreshes = ['/api/schedules', '/api/settings'].map(path => {
    let requests = 0;
    return page.waitForResponse(response => new URL(response.url()).pathname === path && ++requests === 2);
  });
  await page.goto('/');
  const refreshed = await Promise.all(firstSseRefreshes);
  await Promise.all(refreshed.map(response => response.finished()));
  const card = page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first();
  if (!isMobile) {
    // Move through visible points: dragTo scrolls the 600px target after
    // mouse-down, which cancels native HTML dragging in Chromium headless.
    await card.scrollIntoViewIfNeeded();
    const source = await card.boundingBox(), target = await page.locator('#tuesday').boundingBox();
    const x = source.x + source.width / 2, y = source.y + source.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + 10, y + 5, { steps: 3 });
    await page.mouse.move(target.x + target.width / 2, Math.max(target.y + 25, y), { steps: 12 });
    await page.mouse.up();
    const tuesday = new Date(monday); tuesday.setDate(monday.getDate() + 1);
    await expect.poll(async () => (await (await request.get('/api/schedules')).json())[date(tuesday)]?.some(project => project.id === created.project.id)).toBe(true);
  }
  await card.locator('summary').click(); await card.locator('.copy-btn').click();
  await expect(page.locator('#copy-modal')).toBeVisible();
  await page.locator('.copy-date-option:not(.selected)').first().click();
  await page.locator('#confirm-copy').click(); await expect(page.locator('#copy-modal')).not.toBeVisible();
  const all = Object.values(await (await request.get('/api/schedules')).json()).flat().filter(project => project.name === name);
  expect(all).toHaveLength(2); expect(new Set(all.map(project => project.id)).size).toBe(2);
  for (const result of all) expect(result).toMatchObject(project);
});

test('backs up and previews a recovery point through the administrator interface', async ({ page, request, isMobile }) => {
  const created = await (await request.post('/api/backup', { headers: { 'x-admin-password': 'browser-test-password' } })).json();
  await page.goto('/');
  if (isMobile) {
    const result = await page.evaluate(async backupPath => {
      const { createApiClient } = await import('/js/modules/api.js');
      return createApiClient({ getAdminPassword: () => 'browser-test-password' }).fetchBackupPayload(backupPath);
    }, created.backupPath);
    expect(result.format).toBe('scheduling-tool-backup'); return;
  }
  await page.locator('#admin-btn').click(); await page.locator('#admin-password-input').fill('browser-test-password'); await page.locator('#confirm-admin-password').click();
  await expect(page.locator('#admin-unlocked-content')).toBeVisible();
  await page.locator('[data-tab="backup"]').click();
  await page.locator('.restore-backup-btn').first().click();
  await expect(page.locator('#backup-preview-modal')).toBeVisible(); await expect(page.locator('#backup-preview-body')).toContainText('项目总数');
});

test('a move already started in the UI does not overwrite a more recent move of the same card', async ({ page, request, isMobile }) => {
  const current = new Date();
  const monday = new Date(current);
  monday.setDate(current.getDate() - ((current.getDay() + 6) % 7));
  const format = day => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    return format(date);
  });
  const sourceDate = isMobile ? today() : week[0];
  const [firstDate, staleTarget] = week.filter(day => day !== sourceDate);
  const name = `多人拖卡_${Date.now()}`;
  const created = await (await request.post('/api/schedules/projects', { data: { date: sourceDate, project: { name } } })).json();
  await page.goto('/');
  const card = page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first();
  await expect(card).toBeVisible();
  let drop;
  if (isMobile) {
    await card.dispatchEvent('touchstart');
    const sheet = page.locator('#mobile-move-sheet');
    await expect(sheet).toBeVisible();
    drop = () => sheet.locator('button').nth(week.indexOf(staleTarget)).click();
  } else {
    const transfer = await page.evaluateHandle(() => new window.DataTransfer());
    await card.dispatchEvent('dragstart', { dataTransfer: transfer });
    const columns = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    drop = () => page.locator(`#${columns[week.indexOf(staleTarget)]}`).dispatchEvent('drop', { dataTransfer: transfer });
  }
  const firstMove = await request.post('/api/schedules/batch', { data: {
    action: 'move', projectIds: [created.project.id], params: { expectedSourceDate: sourceDate, targetDate: firstDate }
  } });
  expect(firstMove.ok()).toBe(true);
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/schedules/batch'), drop()
  ]);
  expect(response.status()).toBe(409);
  await expect(page.locator('#undo-action')).toBeDisabled();
  const schedules = await (await request.get('/api/schedules')).json();
  expect(Object.entries(schedules).filter(([, projects]) => projects.some(project => project.id === created.project.id))
    .map(([date]) => date)).toEqual([firstDate]);
});

test('renders historical role options as literal text in administrator settings', async ({ page, request }) => {
  const settings = await (await request.get('/api/settings')).json();
  const value = '</textarea><img data-role-injected="true" src="invalid"> & 原始人员';
  const category = settings.roleCategories[0];
  const response = await request.post('/api/settings', { data: { ...settings, [category.optionsKey || `commonCustom_${category.key}`]: [value], customRoleOptions: { ...settings.customRoleOptions, [category.key]: [value] } } });
  expect(response.ok()).toBe(true);
  await page.goto('/'); await page.locator('#admin-btn').click();
  await page.locator('#admin-password-input').fill('browser-test-password'); await page.locator('#confirm-admin-password').click();
  await expect(page.locator('.role-options-textarea').first()).toHaveValue(value);
  await expect(page.locator('[data-role-injected]')).toHaveCount(0);
});

test('dragging a card shows a velocity ghost and labels the hovered drop day', async ({ page, request, isMobile }) => {
  test.skip(isMobile, 'desktop native drag feedback');
  const name = `拖拽惯性反馈_${Date.now()}`;
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name } } });
  await page.goto('/');
  const card = page.locator('.project-card').filter({ hasText: name }).filter({ visible: true }).first();
  await expect(card).toBeVisible();
  const transfer = await page.evaluateHandle(() => new window.DataTransfer());
  await card.dispatchEvent('dragstart', { dataTransfer: transfer });
  await expect(page.locator('.drag-ghost')).toHaveCount(1);
  await page.locator('#tuesday').dispatchEvent('dragover', { dataTransfer: transfer, clientX: 520, clientY: 320 });
  await expect(page.locator('.drag-ghost-target')).toContainText('周二');
  await expect.poll(async () => page.locator('.drag-ghost').evaluate(el => el.style.transform)).toMatch(/rotate\(/);
  await card.dispatchEvent('dragend', { dataTransfer: transfer });
  await expect(page.locator('.drag-ghost')).toHaveCount(0);
});

test('personnel name column width can be resized by keyboard and survives a reload', async ({ page, request }) => {
  await request.post('/api/schedules/projects', { data: { date: today(), project: { name: `列宽拖拽_${Date.now()}` } } });
  await page.goto('/');
  await page.getByRole('button', { name: '人', exact: true }).click();
  const nameCol = page.locator('.personnel-name-col').first();
  await expect(nameCol).toBeVisible();
  const width = async () => Math.round((await nameCol.boundingBox()).width);
  expect(await width()).toBe(140);
  const handle = page.locator('.personnel-col-resize').first();
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  expect(await width()).toBe(156);
  await expect(handle).toHaveAttribute('aria-valuenow', '156');
  await page.reload();
  await page.getByRole('button', { name: '人', exact: true }).click();
  await expect(nameCol).toBeVisible();
  expect(await width()).toBe(156);
  await page.locator('.personnel-col-resize').first().dblclick();
  expect(await width()).toBe(140);
});
