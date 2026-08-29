const crypto = require('crypto');

const release = require('../../version.json');
const { APP_VERSION, SCHEMA_VERSION } = require('../config');
const { normalizeScheduleList, normalizeSettingsPayload } = require('../utils/normalize');

const BACKUP_FORMAT = 'scheduling-tool-backup';
const BACKUP_FORMAT_VERSION = release.backupFormatVersion;

function checksum(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function summarize({ schedules, settings, history = [] }) {
  return {
    schedulesCount: schedules.length,
    projectsCount: schedules.reduce((sum, schedule) => sum + schedule.projects.length, 0),
    templatesCount: Array.isArray(settings.projectTemplates) ? settings.projectTemplates.length : 0,
    historyCount: history.length
  };
}

function createBackupDocument(snapshot, options = {}) {
  const data = {
    settings: snapshot.settings,
    schedules: snapshot.schedules,
    history: Array.isArray(snapshot.history) ? snapshot.history : []
  };
  return {
    format: BACKUP_FORMAT,
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    dataSchemaVersion: SCHEMA_VERSION,
    sourceAppVersion: APP_VERSION,
    createdAt: options.createdAt || new Date().toISOString(),
    reason: options.reason || 'manual',
    manifest: {
      ...summarize(data),
      sha256: checksum(data)
    },
    data
  };
}

function inspectBackupDocument(rawBackup) {
  if (!rawBackup || typeof rawBackup !== 'object' || Array.isArray(rawBackup)) {
    throw new Error('备份文件格式无效');
  }

  const isCurrentFormat = rawBackup.format === BACKUP_FORMAT;
  const warnings = [];
  let source;
  let sourceAppVersion;
  let backupFormatVersion;

  if (isCurrentFormat) {
    backupFormatVersion = Number(rawBackup.backupFormatVersion || 0);
    if (backupFormatVersion < 1 || backupFormatVersion > BACKUP_FORMAT_VERSION) {
      throw new Error(`不支持的备份格式版本: ${rawBackup.backupFormatVersion}`);
    }
    source = rawBackup.data;
    sourceAppVersion = String(rawBackup.sourceAppVersion || 'unknown');
    if (!source || typeof source !== 'object') throw new Error('备份缺少 data 数据区');
    if (!rawBackup.manifest || rawBackup.manifest.sha256 !== checksum(source)) {
      throw new Error('备份校验和不匹配，文件可能已损坏');
    }
  } else {
    backupFormatVersion = 0;
    source = rawBackup;
    sourceAppVersion = String(
      rawBackup.appVersion
      || (typeof rawBackup.version === 'string' ? rawBackup.version : rawBackup.version && rawBackup.version.version)
      || 'legacy'
    );
    warnings.push('旧版备份：恢复时将转换为当前数据格式');
  }

  const settings = normalizeSettingsPayload(source.settings);
  const schedules = normalizeScheduleList(source.schedules);
  const history = Array.isArray(source.history) ? source.history : [];
  const payload = { settings, schedules, history };
  const summary = summarize(payload);

  if (isCurrentFormat) {
    for (const key of ['schedulesCount', 'projectsCount', 'templatesCount', 'historyCount']) {
      if (Number(rawBackup.manifest[key]) !== summary[key]) {
        throw new Error(`备份清单不一致: ${key}`);
      }
    }
  }

  return {
    backupFormatVersion,
    createdAt: rawBackup.createdAt || rawBackup.backupDate || rawBackup.exportDate || null,
    dataSchemaVersion: Number(rawBackup.dataSchemaVersion || 0),
    payload,
    sourceAppVersion,
    summary,
    warnings
  };
}

module.exports = {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  checksum,
  createBackupDocument,
  inspectBackupDocument,
  summarize
};
