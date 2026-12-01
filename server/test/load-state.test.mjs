import fs from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
const source = await fs.readFile(new URL('../../client/js/modules/loadState.js', import.meta.url), 'utf8');
const { createLoadCoordinator } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
it('retains successful data when a later request fails', async () => {
  let value = { original: true }; const status = vi.fn();
  const loader = createLoadCoordinator({ request: async () => { throw new Error('断网'); }, onData: data => { value = data; }, onStatus: status });
  expect(await loader.load()).toBe(false); expect(value).toEqual({ original: true });
  expect(status).toHaveBeenLastCalledWith('error', expect.any(Error));
});
it('does not replace realtime updates with a stale in-flight request', async () => {
  let resolve; const onData = vi.fn();
  const loader = createLoadCoordinator({ request: () => new Promise(done => { resolve = done; }), onData, onStatus: vi.fn() });
  const pending = loader.load(); loader.invalidate(); resolve({ stale: true });
  expect(await pending).toBe(false); expect(onData).not.toHaveBeenCalled();
});
