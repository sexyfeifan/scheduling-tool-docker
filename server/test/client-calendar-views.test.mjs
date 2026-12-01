import fs from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

const modules = new Map();
async function browserModule(url) {
  if (modules.has(url.href)) return modules.get(url.href);
  let source = await fs.readFile(url, 'utf8');
  for (const match of [...source.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]) {
    source = source.replace(match[0], `from '${await browserModule(new URL(match[1], url))}'`);
  }
  const data = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  modules.set(url.href, data);
  return data;
}
const { createPersonnelViewModule } = await import(await browserModule(new URL('../../client/js/modules/personnelView.js', import.meta.url)));
const { createMonthViewModule } = await import(await browserModule(new URL('../../client/js/modules/monthView.js', import.meta.url)));

function fakePage(ids) {
  const nodes = Object.fromEntries(ids.map(id => [id, {
    innerHTML: '', textContent: '', checked: false, handlers: {},
    addEventListener(event, handler) { this.handlers[event] = handler; },
    querySelectorAll() { return []; }
  }]));
  vi.stubGlobal('document', { getElementById: id => nodes[id] });
  vi.stubGlobal('window', { typeColors: { '视频': '#123456' } });
  return nodes;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('calendar rendering regressions', () => {
  it('lists every participant, historical personnel and custom roles in scheduled-only mode', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 0, 31));
    const nodes = fakePage(['personnel-view-table', 'personnel-view-title', 'personnel-scheduled-only']);
    nodes['personnel-scheduled-only'].checked = true;
    const api = {
      getSettings: async () => ({ roleCategories: [{ key: 'director', label: '导演', optionsKey: 'commonDirectors' }, { key: 'makeup', label: '化妆' }], commonDirectors: ['张三', '李四'], customRoleOptions: { makeup: ['化妆甲'] } }),
      fetchSchedules: async () => ({ '2026-01-03': [{ name: '长名称多人项目', type: '视频', director: '张三、李四、历史人员', customFields: { makeup: ['化妆甲', '化妆乙'] } }] })
    };
    await createPersonnelViewModule({ api }).render();
    const html = nodes['personnel-view-table'].innerHTML;
    expect(html.match(/class="personnel-row"/g)).toHaveLength(5);
    expect(html.match(/长名称多人项目<\/div>/g)).toHaveLength(5);
    expect(html).toContain('历史人员');
    expect(html).toContain('化妆乙');
    expect(html).toContain('共 5 人');
  });

  it.each(['month', 'personnel'])('%s navigation does not skip February when starting on January 31', async mode => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 0, 31));
    const nodes = fakePage(['month-view-grid', 'month-view-title', 'month-prev', 'month-next', 'personnel-view-table', 'personnel-view-title', 'personnel-prev', 'personnel-next', 'personnel-scheduled-only']);
    const fetchSchedules = vi.fn(async () => ({}));
    const api = { fetchSchedules, getSettings: async () => ({}) };
    const view = mode === 'month' ? createMonthViewModule({ api }) : createPersonnelViewModule({ api });
    view.init();
    nodes[`${mode}-next`].handlers.click();
    await view.render();
    expect(fetchSchedules).toHaveBeenLastCalledWith('2026-02-01', '2026-02-28');
    nodes[`${mode}-prev`].handlers.click();
    await view.render();
    expect(fetchSchedules).toHaveBeenLastCalledWith('2026-01-01', '2026-01-31');
  });

  it('ignores a late month response after a newer render has completed', async () => {
    const nodes = fakePage(['month-view-grid', 'month-view-title']);
    let resolveOld, resolveNew;
    const fetchSchedules = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNew = resolve; }));
    const view = createMonthViewModule({ api: { fetchSchedules } });
    const old = view.render();
    const latest = view.render();
    const day = fetchSchedules.mock.calls[0][0];
    resolveNew({ [day]: [{ name: '最新数据', type: '视频' }] });
    await latest;
    resolveOld({ [day]: [{ name: '过期数据', type: '视频' }] });
    await old;
    expect(nodes['month-view-grid'].innerHTML).toContain('最新数据');
    expect(nodes['month-view-grid'].innerHTML).not.toContain('过期数据');
  });
});
