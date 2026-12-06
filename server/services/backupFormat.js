const crypto = require('crypto');

const release = require('../../version.json');
const { APP_VERSION, SCHEMA_VERSION } = require('../config');
const { isValidDateString, normalizeScheduleList, normalizeSettingsPayload } = require('../utils/normalize');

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
  if (rawBackup.format && !isCurrentFormat) throw new Error('不支持的备份格式');
  const schemaVersion = Number(rawBackup.dataSchemaVersion || 0);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 0 || schemaVersion > SCHEMA_VERSION) throw new Error('不支持的数据版本');
  const warnings = [];
  let source;
  let sourceAppVersion;
  let backupFormatVersion;

  if (isCurrentFormat) {
    backupFormatVersion = Number(rawBackup.backupFormatVersion || 0);
    if (!Number.isInteger(backupFormatVersion) || backupFormatVersion < 1 || backupFormatVersion > BACKUP_FORMAT_VERSION) {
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

  validateBackupData(source);
  const settings = normalizeSettingsPayload(source.settings);
  const schedules = normalizeScheduleList(source.schedules, { preserve: true });
  const history = Array.isArray(source.history) ? source.history : [];
  const sourceSettings = Array.isArray(source.settings) ? source.settings[0] : source.settings;
  const omissions = [];
  for (const [section, keys] of [['access', ['editPasswordHash', 'shareToken', 'sharePath', 'shareEnabled']], ['webhook', ['url']]]) {
    for (const key of keys) if (!Object.hasOwn(sourceSettings[section] || {}, key)) omissions.push(`${section}.${key}`);
  }
  if (omissions.length) warnings.push('此备份缺少部分访问控制或 Webhook 私密字段，恢复时保留当前对应配置');
  if (!Object.hasOwn(source, 'history')) warnings.push('此备份未包含操作历史，恢复时保留当前历史记录');
  const metadataKeys = new Set(['settings', 'schedules', 'history', 'version', 'appVersion', 'createdAt', 'backupDate', 'exportDate', 'exportedAt', 'sourceAppVersion', 'format', 'backupFormatVersion', 'dataSchemaVersion', 'manifest', 'reason']);
  const extensions = Object.fromEntries(Object.entries(source).filter(([key]) => !metadataKeys.has(key)));
  if (Object.keys(extensions).length) settings.legacyBackupExtensions = { ...settings.legacyBackupExtensions, [checksum(extensions)]: extensions };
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
    warnings,
    omissions,
    historyOmitted: !Object.hasOwn(source, 'history')
  };
}

// A valid empty backup explicitly contains settings and schedules. Never
// interpret an unrelated/partially damaged JSON document as a request to clear data.
function validateBackupData(source) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const settings = Array.isArray(source?.settings) ? source.settings[0] : source?.settings;
  if (!record(settings) || !Object.hasOwn(source, 'schedules')) throw new Error('备份缺少设置或排期数据区');
  if (Array.isArray(source.settings) && source.settings.length !== 1) throw new Error('备份设置结构无效');
  const schedules = source.schedules;
  if (!Array.isArray(schedules) && !record(schedules)) throw new Error('备份排期结构无效');
  const rows = Array.isArray(schedules) ? schedules : Object.entries(schedules).map(([date, projects]) => ({ date, projects }));
  const dates = new Set();
  for (const row of rows) {
    if (!record(row) || !isValidDateString(row.date) || dates.has(row.date) || !Array.isArray(row.projects)) throw new Error('备份日期无效、重复或项目列表损坏');
    dates.add(row.date);
    if (row.projects.some(project => !record(project) || typeof project.name !== 'string')) throw new Error('备份项目结构无效，不能跳过损坏项目');
    for (const project of row.projects) {
      if (['platforms', 'orientations'].some(key => project[key] !== undefined && !Array.isArray(project[key]))) throw new Error('备份项目列表字段损坏');
    }
  }
  if (source.history !== undefined && (!Array.isArray(source.history)
    || source.history.some(item => !record(item) || !item.ts || !item.action))) throw new Error('备份历史记录损坏');
}

module.exports = {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  checksum,
  createBackupDocument,
  inspectBackupDocument,
  summarize,
  validateBackupData
};
