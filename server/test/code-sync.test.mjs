import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('synchronizes matching code and annotated tags to both repositories, refuses dirty workspaces and never overwrites a divergent remote tag', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'scheduling-code-sync-'));
  const workspace = path.join(temp, 'workspace');
  const run = (cmd, args, cwd = workspace) => spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  const git = (...args) => {
    const result = run('git', ['-c', 'user.name=Scheduling Tests', '-c', 'user.email=tests@example.invalid', ...args]);
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  try {
    await fs.mkdir(path.join(workspace, 'scripts'), { recursive: true });
    await fs.copyFile(new URL('../../scripts/sync-code-remotes.sh', import.meta.url), path.join(workspace, 'scripts/sync-code-remotes.sh'));
    await fs.copyFile(new URL('../../scripts/verify-release-source.mjs', import.meta.url), path.join(workspace, 'scripts/verify-release-source.mjs'));
    await fs.writeFile(path.join(workspace, 'version.json'), JSON.stringify({ productVersion: '3.81' }));
    git('init', '-q', '-b', 'codex/sync-test'); git('add', '.'); git('commit', '-qm', 'isolated test release'); git('tag', '-am', 'isolated v3.81', 'v3.81');
    for (const remote of ['origin', 'forgejo']) {
      const repository = path.join(temp, remote);
      git('init', '-q', '--bare', repository); git('remote', 'add', remote, repository);
    }
    const sync = (...args) => run('bash', ['scripts/sync-code-remotes.sh', ...args]);
    expect(sync().status).toBe(0);
    for (const remote of ['origin', 'forgejo']) {
      expect(git('--git-dir', path.join(temp, remote), 'rev-parse', 'refs/heads/codex/sync-test')).toBe(git('rev-parse', 'HEAD'));
      expect(git('--git-dir', path.join(temp, remote), 'rev-parse', 'refs/tags/v3.81')).toBe(git('rev-parse', 'refs/tags/v3.81'));
    }
    expect(sync('--verify-only').status).toBe(0);
    await fs.writeFile(path.join(workspace, 'README.md'), 'Verified publication record.');
    git('add', '.'); git('commit', '-qm', 'documentation after immutable release tag');
    expect(sync('--verify-only').status).not.toBe(0); expect(sync().status).toBe(0);
    await fs.mkdir(path.join(workspace, 'server/browser-tests'), { recursive: true });
    await fs.writeFile(path.join(workspace, 'server/browser-tests/gesture.spec.mjs'), '// corrected physical pointer gesture');
    git('add', '.'); git('commit', '-qm', 'correct image-excluded regression harness');
    expect(sync().status).toBe(0);
    const recorded = git('rev-parse', 'HEAD');
    await fs.writeFile(path.join(workspace, 'server/app.js'), 'do not silently republish changed source');
    git('add', '.'); git('commit', '-qm', 'untagged application change');
    expect(sync().status).not.toBe(0); git('reset', '--hard', recorded);
    await fs.writeFile(path.join(workspace, 'uncommitted.txt'), 'do not publish this');
    expect(sync().status).not.toBe(0); await fs.unlink(path.join(workspace, 'uncommitted.txt'));
    const commit = git('rev-parse', 'HEAD');
    git('--git-dir', path.join(temp, 'forgejo'), 'update-ref', 'refs/tags/v3.81', commit);
    expect(sync('--verify-only').status).not.toBe(0);
    expect(sync().status).not.toBe(0);
    expect(git('--git-dir', path.join(temp, 'forgejo'), 'rev-parse', 'refs/tags/v3.81')).toBe(commit);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
