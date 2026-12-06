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
release.releaseStatus = 'development';
write('version.json', `${JSON.stringify(release, null, 2)}\n`);

for (const file of ['server/package.json', 'server/package-lock.json']) {
  const json = JSON.parse(read(file));
  json.version = release.npmVersion;
  if (json.packages && json.packages['']) json.packages[''].version = release.npmVersion;
  write(file, `${JSON.stringify(json, null, 2)}\n`);
}

const published = release.publishedVersion || version;
write('docker-compose.yml', read('docker-compose.yml').replace(/scheduling-tool:\d+\.\d{2}/g, `scheduling-tool:${published}`));
write('client/sw.js', read('client/sw.js').replace(/scheduling-tool-v\d+\.\d{2}/g, `scheduling-tool-v${version}`));
write('README.md', read('README.md')
  .replace(/^> 当前(?:版本|源码)：.*$/m, `> 当前源码：**v${version}**（本地开发，未发布镜像）| 已发布镜像：\`sexyfeifan/scheduling-tool:${published}\``));
write('docs/API.md', read('docs/API.md').replace(/^> 版本：.*$/m, `> 版本：v${version}（本地开发）| Base URL: \`/api\``));
write('docker-compose.dev.yml', read('docker-compose.dev.yml').replace(/APP_VERSION: '[^']+'/g, `APP_VERSION: '${version}'`));

console.log(`版本已更新为 v${version}`);
