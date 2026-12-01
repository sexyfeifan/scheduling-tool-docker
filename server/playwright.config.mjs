import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduling-browser-tests-'));
export default defineConfig({
  testDir: './browser-tests', workers: 1, timeout: 45000,
  use: { baseURL: 'http://127.0.0.1:3197', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } }],
  webServer: { command: 'node server.js', url: 'http://127.0.0.1:3197/api/ready', reuseExistingServer: false,
    env: { PORT: '3197', LOG_LEVEL: 'silent', DATA_DIR: path.join(root, 'data'), BACKUP_DIR: path.join(root, 'backups'), BACKUP_PASSWORD: 'browser-test-password' } }
});
