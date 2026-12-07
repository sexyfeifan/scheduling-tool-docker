import { expect, test } from './fixtures.mjs';

async function openTestCard(page, request) {
  const dates = await page.evaluate(() => {
    const today = new Date();
    const weekday = (today.getDay() + 6) % 7;
    const target = new Date(today);
    target.setDate(today.getDate() - weekday + (weekday === 0 ? 1 : 0));
    const dateKey = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return { source: dateKey(today), target: dateKey(target), targetLabel: weekday === 0 ? '周二' : '周一' };
  });
  const response = await request.post('/api/schedules/projects', {
    data: {
      date: dates.source,
      project: { name: `隔离长按卡 ${Date.now()}`, type: '视频', platforms: ['微博'], orientations: ['竖屏'],
        legacyFields: { touchCheck: { preserved: true } } }
    }
  });
  expect(response.ok()).toBe(true);
  const { project } = await response.json();
  let reads = 0;
  const initialRefresh = page.waitForResponse(result => new URL(result.url()).pathname === '/api/schedules' && ++reads === 2);
  await page.goto('/');
  await (await initialRefresh).finished();
  const card = page.locator(`#touch-detail-content .project-card[data-project-id="${project.id}"]`);
  const title = card.locator('.project-title > span');
  await expect(title).toBeVisible();
  return { dates, project, card, title };
}

test('releasing a mobile long press leaves the date picker open and a later tap can move and undo', async ({ page, context, browserName, request }) => {
  const { dates, project, card, title } = await openTestCard(page, request);
  const sheet = page.locator('#mobile-move-sheet');
  const overlay = page.locator('.mobile-move-overlay');
  const browserTouch = browserName === 'chromium' ? await context.newCDPSession(page) : null;
  async function holdAndRelease() {
    if (browserTouch) {
      await card.scrollIntoViewIfNeeded();
      const bounds = await card.boundingBox();
      if (!bounds) throw new Error('无法定位测试卡片');
      await browserTouch.send('Input.dispatchTouchEvent', { type: 'touchStart',
        touchPoints: [{ x: bounds.x + bounds.width * 0.4, y: bounds.y + bounds.height * 0.4 }] });
    } else {
      await title.dispatchEvent('touchstart');
    }
    await expect(sheet).toBeVisible();
    if (browserTouch) {
      // A trusted lift synthesizes the click that used to dismiss the overlay.
      await browserTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      expect(await title.evaluate(element => element.dispatchEvent(new Event('touchend', { bubbles: true, cancelable: true })))).toBe(false);
    }
    await expect(sheet).toBeVisible();
    await expect(page.locator('#project-modal')).toBeHidden();
  }
  const matching = async () => {
    const schedules = await (await request.get('/api/schedules')).json();
    return Object.entries(schedules).flatMap(([date, projects]) =>
      projects.filter(card => card.id === project.id).map(card => ({ date, card })));
  };

  await holdAndRelease();
  expect(await matching()).toEqual([{ date: dates.source, card: project }]);
  await sheet.getByRole('button', { name: new RegExp(dates.targetLabel) }).tap();
  await expect(sheet).toBeHidden();
  await expect(overlay).toHaveCount(0);
  await expect.poll(matching).toEqual([{ date: dates.target, card: project }]);

  await page.locator('#mobile-bar-more').tap();
  await page.locator('#undo-action').tap();
  await expect.poll(matching).toEqual([{ date: dates.source, card: project }]);
  await expect(title).toBeVisible();

  await holdAndRelease();
  await sheet.getByRole('button', { name: '取消', exact: true }).tap();
  await expect(overlay).toHaveCount(0);
  await holdAndRelease();
  await page.touchscreen.tap(10, 10);
  await expect(overlay).toHaveCount(0);
  await title.tap();
  await expect(page.locator('#project-name')).toHaveValue(project.name);
});

test('scroll or touch cancellation clears a pending mobile long press', async ({ page, request }) => {
  const { title } = await openTestCard(page, request);
  await page.clock.install();
  for (const canceledBy of ['touchmove', 'touchcancel']) {
    await title.dispatchEvent('touchstart');
    await title.dispatchEvent(canceledBy);
    await page.clock.runFor(650);
    await expect(page.locator('#mobile-move-sheet')).toHaveCount(0);
    if (canceledBy === 'touchmove') await title.dispatchEvent('touchend');
  }
});
