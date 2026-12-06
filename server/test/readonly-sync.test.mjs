import { afterEach, expect, it, vi } from 'vitest';
import { browserModule, Element } from './helpers/browserModules.mjs';
let sequence = 0;
const flush = async () => { for (let step = 0; step < 12; step++) await Promise.resolve(); };
const payload = name => ({ version: '3.81', schedules: name ? { '2026-12-05': [{ id: name, name, status: '待确认' }] } : {}, settings: {} });

async function page(initial = payload('原项目')) {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-05T04:00:00Z'));
  const nodes = new Map(), streams = [], pending = [];
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const document = { getElementById: get, querySelector: get, querySelectorAll: () => [], addEventListener() {}, body: new Element() };
  const response = data => ({ ok: true, headers: { get: () => 'test-etag' }, json: async () => data });
  const fetchMock = vi.fn().mockImplementationOnce(() => initial instanceof Error ? Promise.reject(initial) : Promise.resolve(response(initial)))
    .mockImplementation(() => new Promise((resolve, reject) => pending.push({ resolve: data => resolve(response(data)), respond: resolve, reject })));
  vi.stubGlobal('document', document); vi.stubGlobal('window', { location: { pathname: '/canbox', search: '' }, print() {} });
  vi.stubGlobal('fetch', fetchMock); vi.stubGlobal('EventSource', class { constructor() { streams.push(this); } close() {} });
  await import(`${await browserModule(new URL('../../client/js/readonly.js', import.meta.url))}#test-${sequence++}`);
  await flush();
  return { get, streams, pending, fetchMock };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps the latest readonly response when refresh requests finish out of order', async () => {
  const p = await page(); p.get('refresh-data').handlers.click(); p.get('refresh-data').handlers.click();
  p.pending[1].resolve(payload('新排期')); await flush();
  p.pending[0].resolve(payload()); await flush();
  expect(p.get('stat-projects').textContent).toBe('1'); expect(p.get('view-root').innerHTML).toContain('新排期');
});

it('invalidates an in-flight response as soon as SSE announces a change, before the refresh debounce', async () => {
  const p = await page(); p.get('refresh-data').handlers.click(); p.streams[0].onmessage();
  p.pending[0].resolve(payload()); await flush();
  expect(p.get('stat-projects').textContent).toBe('1');
  await vi.advanceTimersByTimeAsync(180); p.pending[1].resolve(payload('实时排期')); await flush();
  expect(p.get('view-root').innerHTML).toContain('实时排期');
});

it.each(['search-first', 'event-first'])('keeps filtering and live refresh independent: %s', async order => {
  const p = await page(); const search = p.get('schedule-search'); search.value = '匹配';
  const input = () => search.handlers.input(), event = () => p.streams[0].onmessage();
  if (order === 'search-first') { input(); event(); } else { event(); input(); }
  await vi.advanceTimersByTimeAsync(180);
  expect(p.fetchMock).toHaveBeenCalledTimes(2);
  expect(p.get('stat-projects').textContent).toBe('0');
  p.pending[0].resolve(payload('匹配新项目')); await flush();
  expect(p.get('stat-projects').textContent).toBe('1'); expect(p.get('view-root').innerHTML).toContain('匹配新项目');
});

it('preserves loaded records on network failure and ignores stale errors after a successful refresh', async () => {
  const p = await page(); p.get('refresh-data').handlers.click(); p.get('refresh-data').handlers.click();
  p.pending[1].resolve(payload('最新项目')); await flush();
  p.pending[0].reject(new Error('过期错误')); await flush();
  expect(p.get('connection-state').textContent).toBe('实时同步');
  p.get('refresh-data').handlers.click(); p.pending[2].reject(new Error('断网')); await flush();
  expect(p.get('view-root').innerHTML).toContain('最新项目'); expect(p.get('connection-state').textContent).toBe('同步中断');
  expect(p.get('.ro-board').attributes['aria-busy']).toBe('false');
});

it('starts realtime synchronization after retrying a failed initial load', async () => {
  const p = await page(new Error('初始断网')); expect(p.streams).toHaveLength(0);
  p.get('refresh-data').handlers.click(); p.pending[0].resolve(payload('恢复后的项目')); await flush();
  expect(p.streams).toHaveLength(1); expect(p.get('stat-projects').textContent).toBe('1');
});

it('reloads changes missed during a disconnected share stream as soon as it reconnects', async () => {
  const p = await page(); p.streams[0].onopen();
  expect(p.pending).toHaveLength(1);
  p.pending[0].resolve(payload('断线期间新增')); await flush();
  expect(p.get('view-root').innerHTML).toContain('断线期间新增');
});

it('keeps the current rendered data when the server revalidates it with 304', async () => {
  const p = await page(); const original = p.get('view-root').innerHTML;
  p.get('refresh-data').handlers.click();
  expect(p.fetchMock.mock.calls[1][1].headers['If-None-Match']).toBe('test-etag');
  p.pending[0].respond(new Response(null, { status: 304 })); await flush();
  expect(p.get('view-root').innerHTML).toBe(original); expect(p.get('connection-state').textContent).toBe('实时同步');
});
