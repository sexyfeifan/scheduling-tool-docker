import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = process.env.SCHEDULING_BROWSER_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'scheduling-browser-tests-'));
export default defineConfig({
  testDir: './browser-tests', workers: 1, timeout: 45000,
  globalTeardown: './browser-tests/cleanup.mjs',
  use: { baseURL: 'http://127.0.0.1:3197', trace: 'retain-on-failure', screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROME_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROME_EXECUTABLE } : {} },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } }],
  webServer: { command: 'node browser-tests/server.mjs', url: 'http://127.0.0.1:3197/api/ready', reuseExistingServer: false,
    env: { NODE_ENV: 'test', PORT: '3197', LOG_LEVEL: 'silent', DATA_DIR: path.join(root, 'data'), BACKUP_DIR: path.join(root, 'backups'), BACKUP_PASSWORD: 'browser-test-password', BACKUP_REPLICA_DIR: '', WORKSPACE_PASSWORD: '' } }
});
