import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import request from 'supertest';
import { describe, expect, it } from 'vitest';

import appModule from '../app.js';

const { createApp } = appModule;

const clientRoot = new URL('../../client/', import.meta.url);

describe('self-hosted typography', () => {
  it('loads fonts only from local assets and no longer references third-party font hosts', async () => {
    const html = await fs.readFile(new URL('index.html', clientRoot), 'utf8');
    const fontCss = await fs.readFile(new URL('css/fonts.css', clientRoot), 'utf8');
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic|loli)\.(com|net)/);
    expect(html).toContain('href="css/fonts.css"');
    expect(html).not.toContain('preconnect');

    expect(fontCss).not.toMatch(/fonts\.(googleapis|gstatic|loli)\.(com|net)/);
    for (const file of ['nunito-latin-var.woff2', 'noto-sans-sc-gb2312-var.woff2']) {
      const bytes = await fs.readFile(new URL(`assets/fonts/${file}`, clientRoot));
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('wOF2');
      expect(fontCss).toContain(`../assets/fonts/${file}`);
    }
    await expect(fs.stat(new URL('assets/fonts/OFL-Nunito.txt', clientRoot))).resolves.toBeTruthy();
    await expect(fs.stat(new URL('assets/fonts/OFL-NotoSansSC.txt', clientRoot))).resolves.toBeTruthy();
  });

  it('keeps CSP font and style sources self-only', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-font-csp-'));
    const dataDir = path.join(rootDir, 'data');
    const backupDir = path.join(rootDir, 'backups');
    const runtime = createApp({ backupPassword: 'font-csp-test-password', dataDir, backupDir });
    await runtime.store.ensureBootstrapFiles();
    try {
      const res = await request(runtime.app).get('/').expect(200);
      const csp = res.headers['content-security-policy'];
      expect(csp).toContain("font-src 'self' data:");
      expect(csp).toContain("style-src 'self' 'unsafe-inline'");
      expect(csp).not.toContain('fonts.googleapis');
      expect(csp).not.toContain('fonts.loli.net');
      expect(csp).not.toContain('gstatic.loli.net');
    } finally {
      runtime.stop();
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });
});
