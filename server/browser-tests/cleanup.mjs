import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
export default async function cleanup() {
  const root = process.env.SCHEDULING_BROWSER_ROOT;
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('scheduling-browser-tests-')) await fs.rm(root, { recursive: true, force: true });
}
