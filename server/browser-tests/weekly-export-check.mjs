import { expect } from './fixtures.mjs';

export async function seedWeeklyExportCards(request, date) {
  const ids = [];
  for (const project of [
    { name: '周图视频', type: '视频', platforms: ['微博', '抖音', 'B站', '视频号', '小红书'], orientations: ['横屏', '竖屏'] },
    { name: '周图平面', type: '平面', location: '测试场地', status: '已完成' }
  ]) {
    const response = await request.post('/api/schedules/projects', { data: { date, project } });
    expect(response.ok()).toBe(true);
    ids.push((await response.json()).project.id);
  }
  return ids;
}

export async function observeWeeklyExport(page, ids) {
  const screenColors = [];
  for (const id of ids) {
    const card = page.locator(`.project-card[data-project-id="${id}"]:visible`).first();
    await expect(card).toBeVisible();
    let background;
    // The first SSE refresh can replace the same card during style evaluation.
    await expect.poll(async () => {
      background = await card.evaluate(element => window.getComputedStyle(element).backgroundColor);
      return background;
    }).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    screenColors.push([...background.match(/\d+/g).map(Number), 255]);
  }

  // Observe the real renderer's tile geometry after sanitizing the document.
  // The test opens the PNG from the export controls and reads the pixels there.
  await page.evaluate(ids => {
    const render = window.html2canvas;
    window.html2canvas = (element, options) => {
      element.dataset.weeklyExportCheck = '';
      return render(element, {
        ...options,
        onclone(document) {
          options.onclone?.(document);
          const target = document.querySelector('[data-weekly-export-check]');
          const tile = target.getBoundingClientRect();
          window.weeklyExportCheck = {
            scale: options.scale,
            cards: ids.map(id => {
              const card = target.querySelector(`[data-project-id="${id}"]`);
              const rect = card.getBoundingClientRect();
              const title = card.querySelector('.project-title').getBoundingClientRect();
              return {
                left: rect.left - tile.left, top: rect.top - tile.top,
                width: rect.width, height: rect.height,
                titleTop: title.top - tile.top, titleHeight: title.height,
                menuRemoved: !card.querySelector('.card-more, .card-actions, .card-menu, summary')
              };
            })
          };
        }
      });
    };
  }, ids);
  return screenColors;
}

export async function expectWeeklyExportPixels(page, png, screenColors) {
  await expect(png).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect.poll(() => png.evaluate(img => img.naturalWidth)).toBeGreaterThan(600);
  const result = await page.evaluate(async dataUrl => {
    const { scale, cards } = window.weeklyExportCheck;
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const colorAt = (x, y) => [...context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data];

    return cards.map(({ left, top, width, height, titleTop, titleHeight, menuRemoved }) => {
      const inFrame = left >= 0 && top >= 0 && (left + width) * scale <= canvas.width
        && (top + height) * scale <= canvas.height;
      if (!inFrame) return { inFrame };
      let whitePixels = 0;
      // The old white action pill occupied the right end of the title row.
      for (let y = titleTop + 2; y < titleTop + titleHeight - 2; y++) {
        for (let x = left + width * .7; x < left + width - 10; x++) {
          if (colorAt(x, y).slice(0, 3).every(channel => channel >= 252)) whitePixels++;
        }
      }
      return { inFrame, menuRemoved, whitePixels, colors: [
        colorAt(left + width * .72, top + height * .62),
        colorAt(left + width * .88, top + height * .78)
      ] };
    });
  }, await png.getAttribute('src'));

  expect(result).toEqual(screenColors.map(color => ({
    inFrame: true, menuRemoved: true, whitePixels: 0, colors: [color, color]
  })));
}
