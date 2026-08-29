import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const version = process.argv[2];
if (!/^\d+\.\d{2}$/.test(version || '')) {
  throw new Error('版本号必须使用两位小数，例如 3.53');
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, value) => fs.writeFileSync(path.join(root, file), value);

const release = JSON.parse(read('version.json'));
release.productVersion = version;
release.npmVersion = `${version}.0`;
write('version.json', `${JSON.stringify(release, null, 2)}\n`);

for (const file of ['server/package.json', 'server/package-lock.json']) {
  const json = JSON.parse(read(file));
  json.version = release.npmVersion;
  if (json.packages && json.packages['']) json.packages[''].version = release.npmVersion;
  write(file, `${JSON.stringify(json, null, 2)}\n`);
}

write('docker-compose.yml', read('docker-compose.yml').replace(/scheduling-tool:\d+\.\d{2}/g, `scheduling-tool:${version}`));
write('client/sw.js', read('client/sw.js').replace(/scheduling-tool-v\d+\.\d{2}/g, `scheduling-tool-v${version}`));
write('README.md', read('README.md')
  .replace(/当前版本：\*\*v\d+\.\d{2}\*\*/, `当前版本：**v${version}**`)
  .replace(/scheduling-tool:\d+\.\d{2}/g, `scheduling-tool:${version}`));

console.log(`版本已更新为 v${version}`);
