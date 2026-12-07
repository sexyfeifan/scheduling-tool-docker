import vm from 'node:vm';
import { expect, it } from 'vitest';
import { browserModule, mainFunction, Element } from './helpers/browserModules.mjs';

const { createUndoManager, createUndoSnapshot } = await import(await browserModule(new URL('../../client/js/modules/undo.js', import.meta.url)));
const functions = (await Promise.all(['cloneScheduleState', 'collectDatesFromStates', 'syncScheduleDates', 'pushUndoSnapshot', 'undoLastChange', 'resolveCardProject', 'requireCurrentDraft', 'showCopyModal'].map(mainFunction))).join('\n');
const clone = value => JSON.parse(JSON.stringify(value));

async function copyScenario() {
  const initial = { '2026-12-01': [{ id: 'source', name: '待复制项目' }] };
  let persisted = clone(initial), failUndo = false;
  const elements = new Map(), payloads = [];
  const document = { getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    createElement: () => new Element(), querySelectorAll: () => [{ dataset: { date: '2026-12-02' } }] };
  const context = vm.createContext({ document, console, createUndoManager, createUndoSnapshot, initial, currentMonday: new Date('2026-12-01'),
    getWeekDates: () => [], getWeekNumber: () => 1, formatMonthDay: () => '', createProjectId: () => 'copied',
    updateUndoButton() {}, renderSchedule() {}, showToast() {}, withEditAccess: operation => operation(),
    apiClient: { getDataEpoch: () => 'test-dataset', async saveScheduleDates(changes, epoch) {
      expect(epoch).toBe('test-dataset');
      if (payloads.length === 0) persisted['2026-12-04'] = [{ id: 'colleague', name: '同事并发新增' }];
      payloads.push(clone(changes));
      if (failUndo) {
        vm.runInContext("scheduleData['2026-12-05'] = [{ id: 'live', name: '失败期间的实时更新' }]", context);
        throw new Error('断网');
      }
      for (const change of changes) {
        expect(persisted[change.date] || []).toEqual(clone(change.expectedProjects));
        if (change.projects.length) persisted[change.date] = clone(change.projects); else delete persisted[change.date];
      }
      return { schedules: clone(persisted) };
    } } });
  vm.runInContext('let scheduleData = initial; const undoManager = createUndoManager();\n' + functions, context);
  vm.runInContext("showCopyModal('2026-12-01', 'source')", context);
  await document.getElementById('confirm-copy').onclick();
  return { context, payloads, persisted: () => persisted, fail() { failUndo = true; } };
}

it('copies and undoes only its own dates, preserving a colleague project returned in the same response', async () => {
  const scenario = await copyScenario();
  await vm.runInContext('undoLastChange()', scenario.context);
  expect(scenario.persisted()['2026-12-02']).toBeUndefined();
  expect(scenario.persisted()['2026-12-04']).toEqual([{ id: 'colleague', name: '同事并发新增' }]);
  expect(scenario.payloads[1].map(change => change.date)).toEqual(['2026-12-02']);
});

it('retains an undo entry on failure without overwriting realtime data received while waiting', async () => {
  const scenario = await copyScenario(); scenario.fail();
  await expect(vm.runInContext('undoLastChange()', scenario.context)).rejects.toThrow('断网');
  expect(vm.runInContext('undoManager.canUndo()', scenario.context)).toBe(true);
  expect(vm.runInContext("scheduleData['2026-12-05'][0].id", scenario.context)).toBe('live');
  expect(scenario.persisted()['2026-12-02'][0].id).toBe('copied');
});

it('owns immutable snapshots and ignores dates that were not changed by the operation', () => {
  const before = { a: [{ id: 'a', legacyFields: { retained: ['opaque'] } }], b: [] };
  const after = { a: clone(before.a), b: [{ id: 'b' }], c: [{ id: 'other' }] };
  const entry = createUndoSnapshot('复制', before, after, ['a', 'b']);
  expect(Object.keys(entry.before)).toEqual(['b']);
  after.b[0].id = 'changed'; expect(entry.after.b[0].id).toBe('b');
  expect(createUndoSnapshot('未变化', before, before, ['a'])).toBeNull();
});
