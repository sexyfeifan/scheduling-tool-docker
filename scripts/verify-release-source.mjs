import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const release = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const tag = `v${release.productVersion}`;
if (git('status', '--porcelain')) throw new Error('发布前必须提交全部目标版本变更');
if (git('cat-file', '-t', `refs/tags/${tag}`) !== 'tag') throw new Error('发布必须使用对应版本的注解标签');
const source = git('rev-parse', `${tag}^{commit}`);
git('merge-base', '--is-ancestor', source, 'HEAD');
const changed = git('diff', '--name-only', source, 'HEAD').split('\n').filter(Boolean);
const metadata = new Set(['README.md', 'CHANGELOG.md', 'VERSIONING.md', 'version.json', 'docker-compose.yml', 'docs/API.md']);
if (changed.some(file => !metadata.has(file) && !/^docs\/RELEASE-v\d+\.\d{2}\.md$/.test(file))) throw new Error('版本标签之后包含代码变更，请创建新版本；不允许覆盖原镜像');
const original = JSON.parse(git('show', `${source}:version.json`));
for (const key of new Set([...Object.keys(original), ...Object.keys(release)])) {
  if (!['publishedVersion', 'releaseStatus'].includes(key) && JSON.stringify(original[key]) !== JSON.stringify(release[key])) throw new Error(`发布记录不能改变版本源码字段: ${key}`);
}
if (process.argv.includes('--print-commit')) console.log(source);
else console.log(`发布源码核验通过: ${tag} ${source}；当前分支允许仅追加发布记录`);
