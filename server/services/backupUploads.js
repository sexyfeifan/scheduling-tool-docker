const crypto = require('node:crypto');
const { promises: fs, rmSync } = require('node:fs');
const path = require('node:path');
const logger = require('../logger');

const CHUNK_BYTES = 1024 * 1024;
const MAX_BYTES = 64 * CHUNK_BYTES;
const UPLOAD_TTL_MS = 30 * 60 * 1000;
const MAX_UPLOADS = 2;
const PREFIX = 'scheduling-backup-upload-';

function uploadError(status, message) {
  return Object.assign(new Error(message), { status });
}

function createBackupUploads(store) {
  const uploads = new Map();
  const tempDir = path.join(store.dataDir, '.tmp');
  let checkedStaleDirectories = false;

  async function remove(upload) {
    clearTimeout(upload.timer);
    if (upload.dir) await fs.rm(upload.dir, { recursive: true, force: true });
    uploads.delete(upload.id);
  }

  function expire(upload) {
    clearTimeout(upload.timer);
    upload.timer = setTimeout(() => {
      if (upload.busy) expire(upload);
      else remove(upload).catch(err => logger.warn({ err }, '清理临时备份失败'));
    }, UPLOAD_TTL_MS);
    upload.timer.unref();
  }

  async function cleanStaleDirectories() {
    if (checkedStaleDirectories) return;
    const directories = await fs.readdir(tempDir, { withFileTypes: true });
    const active = new Set([...uploads.values()].map(upload => upload.dir));
    for (const entry of directories) {
      if (!entry.isDirectory() || !entry.name.startsWith(PREFIX)) continue;
      const dir = path.join(tempDir, entry.name);
      if (active.has(dir)) continue;
      const info = await fs.stat(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (info && Date.now() - info.mtimeMs >= UPLOAD_TTL_MS) await fs.rm(dir, { recursive: true, force: true });
    }
    checkedStaleDirectories = true;
  }

  async function start(size) {
    if (!Number.isSafeInteger(size) || size <= 0) throw uploadError(400, '备份文件为空或大小无效');
    if (size > MAX_BYTES) throw uploadError(413, '备份超过网页上传上限（64 MiB），请从服务器归档恢复');
    if (uploads.size >= MAX_UPLOADS) throw uploadError(429, '正在处理其他备份，请确认或取消后重试');
    const id = crypto.randomUUID();
    const upload = { id, size, received: 0, busy: true, epoch: store.getDataEpoch() };
    uploads.set(id, upload);
    try {
      await cleanStaleDirectories();
      upload.dir = await fs.mkdtemp(path.join(tempDir, PREFIX));
      upload.file = path.join(upload.dir, 'backup.json');
      await fs.writeFile(upload.file, '', { flag: 'wx', mode: 0o600 });
      upload.busy = false;
      expire(upload);
      return { uploadId: id, chunkBytes: CHUNK_BYTES };
    } catch (error) {
      await remove(upload).catch(err => logger.warn({ err }, '清理失败的备份上传'));
      throw error;
    }
  }

  async function use(id, callback) {
    const upload = uploads.get(id);
    if (!upload) throw uploadError(404, '临时备份不存在或已过期，请重新上传');
    if (upload.busy) throw uploadError(409, '临时备份正在处理，请稍后重试');
    upload.busy = true;
    try {
      return await callback(upload);
    } finally {
      upload.busy = false;
      if (uploads.has(id)) expire(upload);
    }
  }

  function append(id, offset, bytes) {
    return use(id, async upload => {
      if (!Buffer.isBuffer(bytes) || !bytes.length) throw uploadError(400, '缺少备份文件分片');
      if (upload.digest || offset !== upload.received) throw uploadError(409, '备份分片顺序无效，请重新上传');
      if (bytes.length > CHUNK_BYTES || upload.received + bytes.length > upload.size) {
        throw uploadError(413, '备份分片超过允许大小');
      }
      try {
        await fs.appendFile(upload.file, bytes);
      } catch (error) {
        await remove(upload).catch(err => logger.warn({ err }, '清理失败的备份分片'));
        throw error;
      }
      upload.received += bytes.length;
      return { received: upload.received };
    });
  }

  function read(id, processDocument, { restore = false } = {}) {
    return use(id, async upload => {
      if (upload.received !== upload.size) throw uploadError(409, '备份文件尚未上传完毕');
      if (restore && !upload.digest) throw uploadError(409, '请先预检备份，再确认恢复');
      const bytes = await fs.readFile(upload.file);
      const digest = crypto.createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== upload.size || (upload.digest && digest !== upload.digest)) {
        throw uploadError(409, '临时备份内容与预检不一致，请重新上传');
      }
      let document;
      try { document = JSON.parse(bytes.toString('utf8')); } catch (_) {
        throw uploadError(400, '备份文件不是有效的 JSON');
      }
      const result = await processDocument(document, upload.epoch);
      if (restore) {
        // A committed restore remains successful even if the temp file needs
        // to be cleaned up again at shutdown.
        upload.digest = '';
        await remove(upload).catch(err => logger.warn({ err }, '恢复成功，清理临时备份失败'));
      } else {
        upload.digest = digest;
      }
      return result;
    });
  }

  function close() {
    for (const upload of uploads.values()) {
      clearTimeout(upload.timer);
      try {
        if (upload.dir) rmSync(upload.dir, { recursive: true, force: true });
      } catch (err) {
        logger.warn({ err }, '退出时清理临时备份失败');
      }
    }
    uploads.clear();
  }

  return { start, append, read, cancel: id => use(id, remove), close };
}

module.exports = { CHUNK_BYTES, createBackupUploads };
