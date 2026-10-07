import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('gracefully shuts down with editor and shared SSE connections still open', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-shutdown-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    env: { ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'info', PORT: '0',
      DATA_DIR: path.join(root, 'data'), BACKUP_DIR: path.join(root, 'backups'),
      BACKUP_PASSWORD: 'shutdown-test-password' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = once(child, 'close');
  let output = '';
  const portReady = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timeout: ${output}`)), 5000);
    child.stdout.on('data', data => {
      output += data.toString();
      const match = output.match(/服务器运行在端口 (\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
    child.stderr.on('data', data => { output += data.toString(); });
    child.once('error', error => { clearTimeout(timeout); reject(error); });
  });
  const streams = [];
  try {
    const port = await portReady;
    const base = `http://127.0.0.1:${port}`;
    const settings = await fetch(`${base}/api/settings/access`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-password': 'shutdown-test-password' },
      body: JSON.stringify({ shareEnabled: true, sharePath: 'canbox' }) });
    expect(settings.status).toBe(200);
    for (const endpoint of ['/events', '/api/share/events?path=canbox']) {
      const response = await fetch(`${base}${endpoint}`);
      expect(response.status).toBe(200);
      const reader = response.body.getReader();
      streams.push(reader);
      await reader.read();
    }
    child.kill('SIGTERM');
    const [code, signal] = await exited;
    expect({ code, signal }).toEqual({ code: 0, signal: null });
    expect(output).toContain('服务器已安全停止');
    expect(output).not.toContain('优雅关闭超时');
    for (const reader of streams) expect((await reader.read()).done).toBe(true);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
    for (const reader of streams) await reader.cancel().catch(() => {});
    await fs.rm(root, { recursive: true, force: true });
  }
}, 12000);
