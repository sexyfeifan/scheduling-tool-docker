// Explicit test entry point. This control route is never mounted by server.js.
import appModule from '../app.js';
if (process.env.NODE_ENV !== 'test') throw new Error('Browser test server requires NODE_ENV=test');
const runtime = appModule.createApp();
await runtime.store.ensureBootstrapFiles();
runtime.app.post('/__test/disconnect-events', (_req, res) => { runtime.closeEventStreams(); res.json({ disconnected: true }); });
const server = runtime.app.listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => { runtime.stop(); server.closeAllConnections(); server.close(() => process.exit(0)); });
