const fs = require('fs');
const path = require('path');
const release = require('../version.json');

const APP_VERSION = release.productVersion;
const APP_CREATE_DATE = '2026-06-03';
const BUILD_DATE = process.env.BUILD_DATE || APP_CREATE_DATE;
const SCHEMA_VERSION = release.dataSchemaVersion;

function resolveStorageDir(envName, dirName) {
  if (process.env[envName]) {
    return path.resolve(process.env[envName]);
  }

  const siblingDir = path.resolve(__dirname, '..', dirName);
  if (path.basename(__dirname) !== 'server') {
    return path.resolve(__dirname, dirName);
  }

  if (fs.existsSync(siblingDir)) {
    return siblingDir;
  }

  return path.resolve(__dirname, dirName);
}

const DATA_DIR = resolveStorageDir('DATA_DIR', 'data');
const BACKUP_DIR = resolveStorageDir('BACKUP_DIR', 'backups');
const CLIENT_DIR = path.resolve(__dirname, '..', 'client');
const PORT = Number(process.env.PORT || 3000);
const BACKUP_PASSWORD = process.env.BACKUP_PASSWORD || '';
const CORS_ORIGINS = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);
const TRUST_PROXY = process.env.TRUST_PROXY || '';

function validateRuntimeConfig(options = {}) {
  const adminPassword = String(options.backupPassword !== undefined ? options.backupPassword : BACKUP_PASSWORD);
  if (!adminPassword) {
    throw new Error('必须通过 BACKUP_PASSWORD 设置管理员密码，服务拒绝使用公开默认密码启动');
  }
  if (adminPassword.length < 12) {
    throw new Error('BACKUP_PASSWORD 至少需要 12 个字符');
  }
}

module.exports = {
  APP_VERSION,
  APP_CREATE_DATE,
  BUILD_DATE,
  BACKUP_DIR,
  BACKUP_PASSWORD,
  CORS_ORIGINS,
  CLIENT_DIR,
  DATA_DIR,
  PORT,
  SCHEMA_VERSION,
  TRUST_PROXY,
  validateRuntimeConfig
};
