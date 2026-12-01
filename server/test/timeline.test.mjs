import fs from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { normalizeWorkflow, createWorkflowNodeId } from '../../shared/workflow.mjs';
afterEach(() => vi.unstubAllGlobals());
const cached = new Map();
async function load(url) {
  if (cached.has(url.href)) return cached.get(url.href);
  let source = await fs.readFile(url, 'utf8');
  for (const match of [...source.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]) source = source.replace(match[0], `from '${await load(new URL(match[1], url))}'`);
  const data = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`; cached.set(url.href, data); return data;
}
const { timelineEntries, timelineHtml } = await import(await load(new URL('../../client/js/modules/timelineView.js', import.meta.url)));
it('includes unfinished workflows across months and keeps readonly channel and progress labels', () => {
  const schedules = { '2026-11-20': [{ id: 'a', name: '<测试长标题>', platforms: ['微博'], workflow: { owner: '甲', nodes: [{ title: '剪辑', dueDate: '2026-12-05', status: 'doing' }, { title: '脚本', status: 'done' }] } }] };
  const entries = timelineEntries(schedules, '2026-12-01', '2026-12-31'); expect(entries).toHaveLength(1);
  const html = timelineHtml(entries, ['2026-12-01', '2026-12-05']);
  expect(html).toContain('完成 1/2 个节点'); expect(html).toContain('weibo.png'); expect(html).toContain('&lt;测试长标题&gt;');
  expect(html).not.toContain('contenteditable'); expect(html).not.toContain('type="checkbox"');
});
it('shows legacy projects without requiring workflow fields and bounds project pages', () => {
  const entries = Array.from({ length: 11 }, (_, index) => ({ date: '2026-12-01', project: { id: `p${index}`, name: `项目${index}` } }));
  const html = timelineHtml(entries, ['2026-12-01']);
  expect(html).toContain('未设置制作节点'); expect(html).toContain('下一页项目');
  expect(html.match(/class="ro-panorama-title"/g)).toHaveLength(10);
});
it('preserves opaque historical node values and supports HTTP environments without crypto', () => {
  vi.stubGlobal('crypto', undefined);
  const workflow = normalizeWorkflow({ nodes: [['future', 'extension'], { title: '历史节点', meta: { retained: true } }] });
  expect(workflow.nodes[0]).toEqual(['future', 'extension']);
  expect(workflow.nodes[1]).toMatchObject({ title: '历史节点', meta: { retained: true }, id: expect.stringMatching(/^node_/) });
  expect(createWorkflowNodeId()).not.toBe(createWorkflowNodeId());
});
it('renders unknown status names and malformed historical completion timestamps safely', () => {
  const schedules = { '2026-10-01': [{ id: 'old', name: '历史项目', workflow: { nodes: [{ title: '节点', status: 'constructor', completedAt: 123 }] } }] };
  const entries = timelineEntries(schedules, '2026-12-01', '2026-12-31');
  expect(timelineHtml(entries, ['2026-12-01'])).toContain('历史状态');
});
