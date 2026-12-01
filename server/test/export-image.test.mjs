import fs from 'node:fs/promises';
import { expect, it } from 'vitest';
const icons = await fs.readFile(new URL('../../client/js/modules/cardIcons.js', import.meta.url), 'utf8');
const source = (await fs.readFile(new URL('../../client/js/modules/exportImage.js', import.meta.url), 'utf8'))
  .replace('./cardIcons.js', `data:text/javascript;base64,${Buffer.from(icons).toString('base64')}`);
const { planImageTiles } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
it('tiles wide calendars without exceeding edge or pixel limits', () => {
  const tiles = planImageTiles(17000, 1300, 2);
  expect(tiles.length).toBeGreaterThan(1);
  expect(tiles.reduce((area, tile) => area + tile.width * tile.height, 0)).toBe(17000 * 1300);
  for (const tile of tiles) {
    expect(tile.width * tile.scale).toBeLessThanOrEqual(8192);
    expect(tile.height * tile.scale).toBeLessThanOrEqual(8192);
    expect(tile.width * tile.height * tile.scale ** 2).toBeLessThanOrEqual(16000000);
  }
});
it('rejects invalid or unreasonably large exports before allocating canvas memory', () => {
  expect(() => planImageTiles(0, 100)).toThrow('尺寸');
  expect(() => planImageTiles(1000000, 1000000)).toThrow('内容过多');
});
