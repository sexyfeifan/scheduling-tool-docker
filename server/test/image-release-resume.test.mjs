import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const nodePath = path.dirname(process.execPath);
const releaseDigest = 'sha256:' + 'a'.repeat(64);
const amdDigest = 'sha256:' + 'b'.repeat(64);
const armDigest = 'sha256:' + 'c'.repeat(64);
const revision = 'e'.repeat(40);
let sandbox;

beforeEach(() => {
  sandbox = mkdtempSync(path.join(os.tmpdir(), 'scheduling-resume-test-'));
  for (const dir of ['scripts', 'bin', 'server']) mkdirSync(path.join(sandbox, dir));
  for (const script of ['docker-build-push.sh', 'verify-published-image.sh']) {
    copyFileSync(path.join(root, 'scripts', script), path.join(sandbox, 'scripts', script));
  }
  writeFileSync(path.join(sandbox, 'version.json'), JSON.stringify({ productVersion: '3.89' }));
  writeFileSync(path.join(sandbox, 'scripts/check-version.mjs'), '');
  writeFileSync(path.join(sandbox, 'scripts/verify-release-source.mjs'), `console.log('${revision}');`);
  for (const name of ['release-check', 'sync-code-remotes', 'smoke-image', 'verify-image-compatibility']) {
    writeFileSync(path.join(sandbox, 'scripts', name + '.sh'),
      '#!/bin/bash\nprintf "%s\\n" "' + name + ' ${SMOKE_PLATFORM:-} ${EXPECTED_REVISION:-} $*" >> "$LOG"\n' +
      'if [[ "' + name + '" == "verify-image-compatibility" && "${SMOKE_PLATFORM:-}" == "${FAIL_PLATFORM:-none}" ]]; then exit 1; fi\n');
  }
  writeFileSync(path.join(sandbox, 'bin/npm'), '#!/bin/bash\nprintf "npm %s\\n" "$*" >> "$LOG"\n', { mode: 0o755 });
  writeFileSync(path.join(sandbox, 'bin/docker'), `#!/bin/bash
printf 'docker %s\n' "$*" >> "$LOG"
case "$*" in
  "buildx imagetools inspect "*":latest "*)
    cat "$LATEST_DIGEST_FILE" ;;
  "buildx imagetools inspect "*":3.89 "*)
    printf '%s\n' "$TAG_DIGEST" ;;
  "buildx imagetools inspect "*":${'a'.repeat(64)} --raw")
    printf '%s\n' '${JSON.stringify({ manifests: [
      { digest: amdDigest, platform: { os: 'linux', architecture: 'amd64' } },
      { digest: armDigest, platform: { os: 'linux', architecture: 'arm64' } }
    ] })}' ;;
  "pull --platform "*)
    ;;
  "buildx imagetools create --tag "*":latest "*)
    printf '%s\n' "$TAG_DIGEST" > "$LATEST_DIGEST_FILE" ;;
  *)
    exit 9 ;;
esac
`, { mode: 0o755 });
});
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

function resume(options = {}) {
  const log = path.join(sandbox, 'command.log');
  writeFileSync(log, '');
  const { status, stderr } = spawnSync('bash', ['scripts/docker-build-push.sh'], {
    cwd: sandbox, encoding: 'utf8', env: {
      PATH: [path.join(sandbox, 'bin'), nodePath, process.env.PATH].join(path.delimiter),
      LOG: log, LATEST_DIGEST_FILE: path.join(sandbox, 'latest'), DOCKERHUB_NAMESPACE: 'mock',
      VERSION: '3.89', TAG_DIGEST: releaseDigest, RESUME_DIGEST: releaseDigest, PUSH_LATEST: '1',
      ...options
    }
  });
  return { status, stderr, commands: readFileSync(log, 'utf8') };
}

it('resumes the exact uploaded index without a build or tag push, then verifies latest', () => {
  const { status, commands } = resume();
  expect(status).toBe(0);
  expect(commands).toContain('sync-code-remotes   --verify-only');
  expect(commands).toContain(`smoke-image linux/amd64 ${revision} mock/scheduling-tool@${amdDigest}`);
  expect(commands).toContain(`smoke-image linux/arm64 ${revision} mock/scheduling-tool@${armDigest}`);
  expect(commands).toContain(`imagetools create --tag mock/scheduling-tool:latest mock/scheduling-tool@${releaseDigest}`);
  expect(commands).toContain('imagetools inspect mock/scheduling-tool:latest');
  expect(commands).not.toContain('docker buildx build');
});

it('leaves latest untouched when tag changed, an architecture fails, or promotion is disabled', () => {
  for (const options of [
    { TAG_DIGEST: amdDigest },
    { FAIL_PLATFORM: 'linux/arm64' },
    { PLATFORMS: 'linux/arm64' },
    { RESUME_DIGEST: 'not-a-sha256' }
  ]) {
    const { status, commands } = resume(options);
    expect(status).not.toBe(0);
    expect(commands).not.toContain('imagetools create');
    expect(commands).not.toContain('docker buildx build');
  }
  const result = resume({ PUSH_LATEST: '0' });
  expect(result.status).toBe(0);
  expect(result.commands).not.toContain('imagetools create');
});
