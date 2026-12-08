import { afterEach, expect, it, vi } from 'vitest';
import { normalizeWorkflow, createWorkflowNodeId } from '../../shared/workflow.mjs';
import { browserModule } from './helpers/browserModules.mjs';
afterEach(() => vi.unstubAllGlobals());
const { timelineHtml } = await import(await browserModule(new URL('../../client/js/modules/timelineView.js', import.meta.url)));
it('shows a single shooting date, clickable project name and channel for a project with legacy workflow data', () => {
  const project = { id: 'a', name: '<测试长标题>', platforms: ['微博'], workflow: { owner: '历史负责人', nodes: [{ title: '剪辑', dueDate: '2026-12-05', status: 'doing' }] } };
  const entries = [{ date: '2026-12-01', project }];
  const html = timelineHtml(entries, ['2026-12-01', '2026-12-05']);
  expect(html).toContain('data-project-id="a" data-date="2026-12-01"');
  expect(html).toContain('weibo.png');
  expect(html).toContain('&lt;测试长标题&gt;');
  expect(html.match(/class="ro-milestone"/g)).toHaveLength(1);
  expect(html).not.toMatch(/制作节点|历史负责人|剪辑/);
});
it('shows ten projects per page with navigation to the remaining project', () => {
  const entries = Array.from({ length: 11 }, (_, index) => ({ date: '2026-12-01', project: { id: `p${index}`, name: `项目${index}` } }));
  const html = timelineHtml(entries, ['2026-12-01']);
  expect(html).toContain('下一页项目');
  expect(html.match(/class="ro-panorama-title"/g)).toHaveLength(10);
  const last = timelineHtml(entries, ['2026-12-01'], 1);
  expect(last).toContain('上一页项目');
  expect(last.match(/class="ro-panorama-title"/g)).toHaveLength(1);
  expect(last).not.toContain('下一页项目');
});
it('preserves opaque historical node values and supports HTTP environments without crypto', () => {
  vi.stubGlobal('crypto', undefined);
  const workflow = normalizeWorkflow({ nodes: [['future', 'extension'], { title: '历史节点', meta: { retained: true } }] });
  expect(workflow.nodes[0]).toEqual(['future', 'extension']);
  expect(workflow.nodes[1]).toMatchObject({ title: '历史节点', meta: { retained: true }, id: expect.stringMatching(/^node_/) });
  expect(createWorkflowNodeId()).not.toBe(createWorkflowNodeId());
});
