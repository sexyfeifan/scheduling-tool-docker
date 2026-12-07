import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.env.SCHEDULING_BROWSER_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'scheduling-browser-tests-'));
const port = process.env.SCHEDULING_BROWSER_PORT || '3197';
const baseURL = `http://127.0.0.1:${port}`;
const webkitTests = /mobile-webkit\.spec\.mjs$/;
const chromiumOptions = process.env.PLAYWRIGHT_CHROME_EXECUTABLE
  ? { executablePath: process.env.PLAYWRIGHT_CHROME_EXECUTABLE } : {};
const projects = [
  { name: 'desktop', testIgnore: webkitTests, use: { ...devices['Desktop Chrome'], launchOptions: chromiumOptions } },
  { name: 'mobile', testIgnore: webkitTests, use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium', launchOptions: chromiumOptions } }
];
if (process.env.SCHEDULING_WEBKIT === '1') {
  projects.push({ name: 'mobile-webkit', testMatch: webkitTests, use: { ...devices['iPhone 13'] } });
}

export default defineConfig({
  testDir: './browser-tests', workers: 1, timeout: 45000,
  globalTeardown: './browser-tests/cleanup.mjs',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects,
  webServer: {
    command: 'node browser-tests/server.mjs', url: baseURL + '/api/ready', reuseExistingServer: false,
    env: {
      NODE_ENV: 'test', PORT: port, LOG_LEVEL: 'silent', DATA_DIR: path.join(root, 'data'),
      BACKUP_DIR: path.join(root, 'backups'), BACKUP_PASSWORD: 'browser-test-password',
      BACKUP_REPLICA_DIR: '', WORKSPACE_PASSWORD: ''
    }
  }
});
