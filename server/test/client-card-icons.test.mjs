import fs from 'fs/promises';

import { describe, expect, it } from 'vitest';

const modulePath = new URL('../../client/js/modules/cardIcons.js', import.meta.url);
const moduleSource = await fs.readFile(modulePath, 'utf8');
const {
  renderProjectCardIcons,
  resolveOrientation,
  resolvePlatformIcon
} = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);

describe('project card icons', () => {
  it('maps configured platform labels and common aliases to local assets', () => {
    expect(resolvePlatformIcon('微博')).toBe('/assets/card-icons/weibo.png');
    expect(resolvePlatformIcon('TikTok')).toBe('/assets/card-icons/douyin.png');
    expect(resolvePlatformIcon('Bilibili')).toBe('/assets/card-icons/bilibili.png');
    expect(resolvePlatformIcon('微信视频号')).toBe('/assets/card-icons/shipinhao.png');
    expect(resolvePlatformIcon('RedNote')).toBe('/assets/card-icons/xiaohongshu.png');
  });

  it('uses the portrait phone for vertical and a counter-clockwise variant for landscape', () => {
    expect(resolveOrientation('竖屏')).toEqual({ label: '竖屏', landscape: false });
    expect(resolveOrientation('横屏')).toEqual({ label: '横屏', landscape: true });
    const html = renderProjectCardIcons({ orientations: ['竖屏', '横屏'] });
    expect(html).toContain('card-orientation-icon');
    expect(html).toContain('is-landscape');
    expect(html.match(/orientation-phone\.png/g)).toHaveLength(2);
  });

  it('keeps unknown custom platforms as text instead of hiding their data', () => {
    const html = renderProjectCardIcons({ platforms: ['微博', '自定义渠道'] });
    expect(html).toContain('/assets/card-icons/weibo.png');
    expect(html).toContain('card-platform-fallback');
    expect(html).toContain('自定义渠道');
  });
});
