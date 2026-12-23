import fs from 'fs/promises';

import { describe, expect, it } from 'vitest';

const modulePath = new URL('../../client/js/modules/utils.js', import.meta.url);
const moduleSource = await fs.readFile(modulePath, 'utf8');
const { contrastOnWhite, ensureTextContrast } = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`);

const DEFAULT_TYPE_COLORS = ['#10B981', '#EC4899', '#3B82F6', '#8B5CF6', '#FF8C00'];

describe('type tag contrast colors', () => {
  it('darkens the default type colors until white text reaches WCAG AA', () => {
    for (const color of DEFAULT_TYPE_COLORS) {
      const readable = ensureTextContrast(color);
      expect(contrastOnWhite(readable)).toBeGreaterThanOrEqual(4.5);
      expect(readable).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('leaves already readable colors untouched and keeps invalid input intact', () => {
    expect(ensureTextContrast('#7a3b00')).toBe('#7a3b00');
    expect(ensureTextContrast('not-a-color')).toBe('not-a-color');
    expect(contrastOnWhite('not-a-color')).toBe(0);
  });

  it('keeps a little extra headroom for translucent readonly chip backgrounds', () => {
    const readable = ensureTextContrast('#8B5CF6', 5);
    expect(contrastOnWhite(readable)).toBeGreaterThanOrEqual(5);
    expect(contrastOnWhite(ensureTextContrast('#8B5CF6'))).toBeLessThan(contrastOnWhite(readable));
  });
});
