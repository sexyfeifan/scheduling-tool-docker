import { afterEach, expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { browserModule, Element, mainFunction } from './helpers/browserModules.mjs';
const { getPersonnelChoices, renderPersonnelChoices } = await import(await browserModule(new URL('../../client/js/modules/personnelManagement.js', import.meta.url)));
afterEach(() => vi.unstubAllGlobals());

it('renders stored HTML, quotes and role labels strictly as text and roundtrips delimiter-containing names', () => {
  const createElement = vi.fn(() => {
    const node = new Element();
    Object.defineProperty(node, 'innerHTML', { set() { throw new Error('Do not parse stored names as HTML'); } });
    return node;
  });
  vi.stubGlobal('document', { createElement });
  const name = '<img src=x onerror="alert(1)">|甲&乙', role = '<svg/onload=alert(1)>';
  const choices = getPersonnelChoices({ roleCategories: [{ key: 'makeup', label: role }], customRoleOptions: { makeup: [name] } });
  const container = new Element(), select = new Element();
  renderPersonnelChoices(container, select, choices);
  const card = container.children[0];
  expect(card.children[1].textContent).toBe(name); expect(card.children[2].textContent).toBe(role);
  expect(select.children[1].textContent).toBe(`${name} (${role})`);
  expect(JSON.parse(select.children[1].value)).toEqual({ name, roleKey: 'makeup' });
  card.handlers.click(); expect(select.value).toBe(card.dataset.value);
  expect(createElement.mock.calls.map(call => call[0])).not.toContain('img');
});

it('retains common personnel choices when older settings omit role definitions', () => {
  expect(getPersonnelChoices({ commonDirectors: ['张三'] })).toContainEqual(expect.objectContaining({ name: '张三', roleKey: 'director' }));
});

it.each(['rename', 'transfer'])('wires the actual %s controls to the server-side full-history operation', async action => {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const settings = { commonDirectors: ['旧名'], roleCategories: [{ key: 'director', label: '导演', optionsKey: 'commonDirectors' }] };
  const maintainPersonnel = vi.fn(async () => ({ affectedProjects: 400, affectedFields: 400, schedules: {} }));
  const context = vm.createContext({ document: { getElementById: get, querySelectorAll: () => [] }, window: {},
    getPersonnelChoices, renderPersonnelChoices() {}, settingAPI: { getSettings: async () => settings },
    apiClient: { maintainPersonnel }, withEditAccess: operation => operation(), confirm: () => true, showToast() {}, renderSchedule() {} });
  vm.runInContext('let _dataMgmtBound = false; let roleCategories = []; let scheduleData = {};\n' + await mainFunction('loadDataManagement'), context);
  await vm.runInContext('loadDataManagement()', context);
  get(`${action}-source-select`).value = JSON.stringify({ name: '旧名', roleKey: 'director' });
  if (action === 'rename') get('rename-target-input').value = '新名';
  else get('transfer-target-select').value = JSON.stringify({ name: '新名', roleKey: 'director' });
  await get(`${action}-execute-btn`).handlers.click();
  expect(maintainPersonnel).toHaveBeenCalledExactlyOnceWith({ action, source: { name: '旧名', roleKey: 'director' },
    target: action === 'rename' ? { name: '新名' } : { name: '新名', roleKey: 'director' } });
  expect(get(`${action}-execute-btn`).disabled).toBe(false);
});
