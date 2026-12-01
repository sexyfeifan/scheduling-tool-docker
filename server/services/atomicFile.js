const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

async function atomicWriteJson(target, value) {
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(value, null, 2), 'utf8');
    await handle.sync(); await handle.close(); handle = null;
    await fs.rename(temporary, target);
  } finally {
    if (handle) await handle.close();
    await fs.rm(temporary, { force: true });
  }
}
module.exports = { atomicWriteJson };
