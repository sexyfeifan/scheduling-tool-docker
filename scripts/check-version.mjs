import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const release = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'server/package.json'), 'utf8'));
const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(root, 'client/sw.js'), 'utf8');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

const expected = release.productVersion;
const checks = [
  [pkg.version === release.npmVersion, `server/package.json=${pkg.version}`],
  [compose.includes(`scheduling-tool:${release.publishedVersion || expected}`), 'docker-compose.yml'],
  [serviceWorker.includes(`scheduling-tool-v${expected}`), 'client/sw.js'],
  [readme.includes(`**v${expected}**`), 'README.md']
];

const failures = checks.filter(([ok]) => !ok).map(([, label]) => label);
if (failures.length) {
  throw new Error(`版本不一致: ${failures.join(', ')}`);
}
console.log(`版本一致: v${expected}`);
