import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const compose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
const options = {
  WORKSPACE_USERNAME: 'isolated-editor',
  WORKSPACE_PASSWORD: 'isolated-workspace-password',
  BACKUP_REPLICA_DIR: '/app/backup-replica',
  BACKUP_VERIFY_AFTER_CREATE: '1'
};
const defaults = {
  WORKSPACE_USERNAME: 'admin',
  WORKSPACE_PASSWORD: '',
  BACKUP_REPLICA_DIR: '',
  BACKUP_VERIFY_AFTER_CREATE: '0'
};

it.skipIf(compose.error?.code === 'ENOENT' || compose.status !== 0)
  .each([['docker-compose.yml', 'scheduling-tool'], ['docker-compose.dev.yml', 'scheduling-tool-dev']])(
    'passes or defaults all optional workspace/backup settings in %s', (file, name) => {
      const temp = mkdtempSync(path.join(tmpdir(), 'scheduling-compose-test-'));
      const envFile = path.join(temp, 'test.env');
      try {
        const env = { ...process.env };
        for (const key of ['BACKUP_PASSWORD', ...Object.keys(options)]) delete env[key];
        for (const enabled of [false, true]) {
          const values = enabled ? options : {};
          writeFileSync(envFile, Object.entries({ BACKUP_PASSWORD: 'isolated-compose-password', ...values })
            .map(([key, value]) => `${key}=${value}`).join('\n') + '\n');
          const result = spawnSync('docker', [
            'compose', '--env-file', envFile, '-f', path.join(root, file), 'config', '--format', 'json'
          ], { cwd: root, env, encoding: 'utf8' });
          expect(result.status, result.stderr).toBe(0);
          const service = JSON.parse(result.stdout).services[name];
          expect(service.environment).toMatchObject(enabled ? options : defaults);
          expect(service.user).toBe('0:0');
          expect(service.volumes.map(volume => volume.target)).toEqual(expect.arrayContaining(['/app/data', '/app/backups']));
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
  );
