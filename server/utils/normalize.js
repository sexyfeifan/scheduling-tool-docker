const crypto = require('crypto');
const { normalizeWorkflow } = require('../../shared/workflow.mjs');
const bcrypt = require('bcryptjs');
const { APP_CREATE_DATE, APP_VERSION, SCHEMA_VERSION } = require('../config');

const DEFAULT_ROLE_CATEGORIES = [
  { key: 'location', label: '拍摄地', type: 'radio', optionsKey: 'commonLocations' },
  { key: 'director', label: '导演', type: 'checkbox', optionsKey: 'commonDirectors' },
  { key: 'photographer', label: '摄影师', type: 'checkbox', optionsKey: 'commonPhotographers' },
  { key: 'production', label: '制片', type: 'checkbox', optionsKey: 'commonProductionFacilities' },
  { key: 'rd', label: '研发', type: 'checkbox', optionsKey: 'commonRdFacilities' },
  { key: 'operational', label: '运营', type: 'checkbox', optionsKey: 'commonOperationalFacilities' },
  { key: 'audio', label: '录音', type: 'checkbox', optionsKey: 'commonAudioFacilities' },
  { key: 'business', label: '商务', type: 'checkbox', optionsKey: 'commonBusinessFacilities' }
];

const DEFAULT_SETTINGS = {
  projectTypes: ['平面', '视频', '直播', '试做', '特殊'],
  typeColors: { '平面': '#10B981', '视频': '#EC4899', '直播': '#3B82F6', '试做': '#8B5CF6', '特殊': '#FF8C00' },
  platforms: ['微博', 'B站', '抖音', '小红书', '视频号'],
  roleCategories: DEFAULT_ROLE_CATEGORIES,
  commonLocations: [],
  commonDirectors: [],
  commonPhotographers: [],
  commonProductionFacilities: [],
  commonRdFacilities: [],
  commonOperationalFacilities: [],
  commonAudioFacilities: [],
  commonBusinessFacilities: [],
  customRoleOptions: {},
  projectTemplates: [],
  access: {
    editPasswordHash: '',
    shareEnabled: false,
    shareToken: '',
    sharePath: 'canbox'
  },
  webhook: {
    enabled: false,
    url: '',
    platform: 'custom',
    dailyTemplate: '',
    weeklyTemplate: ''
  },
  apiReadOnly: false
};

function isValidDateString(value) {
  // 首先检查格式
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  // 检查日期是否真实存在（如拒绝 2024-02-30）
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function normalizeText(value, maxLength = 200) {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().slice(0, maxLength);
}

function normalizeTextArray(values, maxItems = 200, maxLength = 100) {
  if (!Array.isArray(values)) {
    return [];
  }

  return [...new Set(
    values
      .map((item) => normalizeText(item, maxLength))
      .filter(Boolean)
  )].slice(0, maxItems);
}

function splitPersonnelNames(value) {
  const values = Array.isArray(value) ? value : [value];
  return [...new Set(values
    .flatMap((item) => typeof item === 'string' ? item.split(/[、,，;；/|]+/) : [])
    .map((item) => normalizeText(item, 120))
    .filter(Boolean))];
}

function normalizePersonnelValue(value) {
  return splitPersonnelNames(value).join('、');
}

function normalizeProject(project, options = {}) {
  const validStatuses = ['待确认', '已确认', '已完成', '取消'];
  const rawStatus = project && project.status;
  const rawStartTime = normalizeText(project && project.startTime, 10);
  const base = {
    id: normalizeText(options.id || (project && project.id), options.preserve ? Infinity : 80) || generateId('project'),
    name: normalizeText(project && project.name, 120),
    location: normalizeText(project && project.location, 120),
    director: normalizePersonnelValue(project && project.director),
    photographer: normalizePersonnelValue(project && project.photographer),
    production: normalizePersonnelValue(project && project.production),
    rd: normalizePersonnelValue(project && project.rd),
    operational: normalizePersonnelValue(project && project.operational),
    audio: normalizePersonnelValue(project && project.audio),
    business: normalizePersonnelValue(project && project.business),
    type: normalizeText(project && project.type, 40),
    startTime: rawStartTime && /^\d{1,2}:\d{2}$/.test(rawStartTime) ? rawStartTime : '',
    laodao: Boolean(project && project.laodao),
    isAdvertiser: Boolean(project && project.isAdvertiser),
    advertiserNo: normalizeText(project && project.advertiserNo, 60),
    status: validStatuses.includes(rawStatus) ? rawStatus : '待确认',
    platforms: Array.isArray(project && project.platforms) ? project.platforms.filter(p => typeof p === 'string' && p.trim()).map(p => p.trim()).slice(0, 10) : [],
    orientations: Array.isArray(project && project.orientations) ? project.orientations.filter(o => ['横屏', '竖屏'].includes(o)) : []
  };

  if (project && project.customFields && typeof project.customFields === 'object') {
    const customFields = {};
    for (const [key, value] of Object.entries(project.customFields)) {
      customFields[normalizeText(key, 40)] = Array.isArray(value) ? normalizePersonnelValue(value) : normalizeText(value, 120);
    }
    base.customFields = customFields;
  }
  const workflow = normalizeWorkflow(project?.workflow || project?.legacyFields?.workflow);
  if (workflow) base.workflow = workflow;
  if (typeof project?.endTime === 'string') base.endTime = project.endTime;

  // Storage/restore must not apply new-entry limits to historical values.
  // Canonical defaults still fill missing fields; existing values remain intact.
  if (options.preserve && project && typeof project === 'object') {
    for (const key of Object.keys(base)) {
      if (key !== 'id' && Object.hasOwn(project, key)) base[key] = JSON.parse(JSON.stringify(project[key]));
    }
  }

  // 旧版本或扩展版本中的未知字段不能在升级/恢复时静默丢失。
  // 将其收拢到 legacyFields，待后续版本识别后仍可完整还原。
  if (project && typeof project === 'object' && !Array.isArray(project)) {
    const knownKeys = new Set([
      'id', 'name', 'location', 'director', 'photographer', 'production', 'rd',
      'operational', 'audio', 'business', 'type', 'startTime', 'laodao',
      'isAdvertiser', 'advertiserNo', 'status', 'platforms', 'orientations',
      'customFields', 'legacyFields'
    ]);
    if (workflow) knownKeys.add('workflow');
    if (typeof project.endTime === 'string') knownKeys.add('endTime');
    const legacyFields = project.legacyFields && typeof project.legacyFields === 'object'
      && !Array.isArray(project.legacyFields)
      ? { ...project.legacyFields }
      : {};

    for (const [key, value] of Object.entries(project)) {
      if (knownKeys.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      try {
        legacyFields[key] = JSON.parse(JSON.stringify(value));
      } catch (_) {
        // 无法序列化的运行时值本来就不能存在于 JSON 备份中，安全忽略。
      }
    }

    if (Object.keys(legacyFields).length > 0) base.legacyFields = legacyFields;
  }

  return base;
}

function normalizeProjects(projects, options = {}) {
  if (!Array.isArray(projects)) {
    return null;
  }

  const existingProjects = Array.isArray(options.existingProjects) ? options.existingProjects : [];
  const existingIds = new Set(existingProjects.map(project => project.id));
  const usedIds = new Set(Array.isArray(options.reservedIds) ? options.reservedIds : []);

  return projects
    .map((project, index) => {
      let id = normalizeText(project && project.id, options.preserve || existingIds.has(project?.id) ? Infinity : 80);
      if (!id) id = normalizeText(existingProjects[index] && existingProjects[index].id, 80);
      if (!id || usedIds.has(id)) {
        do { id = generateId('project'); } while (usedIds.has(id));
      }
      usedIds.add(id);
      const historical = existingIds.has(id);
      const normalized = normalizeProject(project, { id, preserve: options.preserve || historical });
      if (options.preserve && project?.id !== undefined && project.id !== id) {
        const previous = normalized.legacyFields?.originalProjectIds;
        normalized.legacyFields = { ...normalized.legacyFields, originalProjectIds: [...new Set([...(Array.isArray(previous) ? previous : previous === undefined ? [] : [previous]), project.id])] };
      }
      return normalized;
    })
    .filter((project) => options.preserve || project.name || existingIds.has(project.id))
    .slice(0, options.preserve ? Infinity : Math.max(500, existingProjects.length));
}

function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeTemplate(template, index = 0, options = {}) {
  const defaults = normalizeProject((template && template.defaults) || {}, options);
  delete defaults.id;
  return {
    ...(options.preserve ? template : {}),
    id: normalizeText(template && template.id, options.preserve ? Infinity : 80) || generateId(`tpl${index}`),
    name: normalizeText(template && template.name, options.preserve ? Infinity : 80),
    defaults
  };
}

function normalizeTemplateList(templates) {
  if (!Array.isArray(templates)) {
    return [];
  }

  return templates
    .map((template, index) => normalizeTemplate(template, index, { preserve: true }))
    .filter((template) => template.name);
}

function hashPassword(password) {
  // 提高 bcrypt cost factor 从 10 到 12，增强安全性
  // cost factor 每增加 1，计算时间翻倍，更难暴力破解
  return bcrypt.hashSync(String(password), 12);
}

function verifyPassword(candidate, hash) {
  if (!hash) return false;
  // Support legacy SHA-256 hashes during transition
  if (/^[a-f0-9]{64}$/.test(hash)) {
    return crypto.createHash('sha256').update(String(candidate)).digest('hex') === hash;
  }
  return bcrypt.compareSync(String(candidate), hash);
}

function normalizeAccessConfig(rawAccess, options = {}) {
  const access = rawAccess || {};
  const shareToken = normalizeText(access.shareToken, 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const sharePath = normalizeText(access.sharePath || 'canbox', 40).replace(/[^a-zA-Z0-9_-]/g, '') || 'canbox';
  const normalized = {
    ...access,
    editPasswordHash: normalizeText(access.editPasswordHash, 128),
    shareEnabled: Boolean(access.shareEnabled),
    shareToken,
    sharePath
  };
  if (options.preserve) for (const key of ['editPasswordHash', 'shareToken', 'sharePath']) {
    if (typeof access[key] === 'string') normalized[key] = access[key];
  }
  return normalized;
}

function normalizeWebhookConfig(rawWebhook) {
  const wh = rawWebhook && typeof rawWebhook === 'object' ? rawWebhook : {};
  const validPlatforms = ['dingtalk', 'feishu', 'wecom', 'custom'];
  const platform = validPlatforms.includes(wh.platform) ? wh.platform : 'custom';
  return {
    ...wh,
    enabled: Boolean(wh.enabled),
    url: normalizeText(wh.url, Infinity),
    platform,
    dailyTemplate: normalizeText(wh.dailyTemplate, Infinity),
    weeklyTemplate: normalizeText(wh.weeklyTemplate, Infinity)
  };
}

function normalizeRoleCategories(rawCategories) {
  if (!Array.isArray(rawCategories)) {
    return DEFAULT_ROLE_CATEGORIES;
  }

  const seen = new Set();
  const result = [];
  for (const cat of rawCategories) {
    if (!cat || typeof cat !== 'object') continue;
    const key = normalizeText(cat.key, Infinity);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = normalizeText(cat.label, Infinity) || key;
    const type = cat.type === 'radio' ? 'radio' : 'checkbox';
    const optionsKey = normalizeText(cat.optionsKey, Infinity) || `commonCustom_${key}`;
    result.push({ ...cat, key, label, type, optionsKey });
  }
  return result.length > 0 ? result : DEFAULT_ROLE_CATEGORIES;
}

function normalizeSettingsPayload(rawSettings) {
  const base = rawSettings && typeof rawSettings === 'object'
    ? (Array.isArray(rawSettings) ? (rawSettings[0] || {}) : rawSettings)
    : {};

  const roleCategories = normalizeRoleCategories(base.roleCategories);

  const typeColors = { ...DEFAULT_SETTINGS.typeColors };
  if (base.typeColors && typeof base.typeColors === 'object') {
    for (const [key, value] of Object.entries(base.typeColors)) {
      const name = normalizeText(key, Infinity);
      if (name && !['__proto__', 'constructor', 'prototype'].includes(name)
        && typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) typeColors[name] = value;
    }
  }
  const textArray = values => normalizeTextArray(values, Infinity, Infinity);
  const projectTypes = textArray(base.projectTypes);
  const platforms = textArray(base.platforms);

  const customRoleOptions = {};
  if (base.customRoleOptions && typeof base.customRoleOptions === 'object') {
    for (const [key, values] of Object.entries(base.customRoleOptions)) {
      if (!['__proto__', 'constructor', 'prototype'].includes(key)) customRoleOptions[key] = textArray(values);
    }
  }

  return {
    ...base,
    projectTypes: projectTypes.length ? projectTypes : [...DEFAULT_SETTINGS.projectTypes],
    typeColors,
    platforms: platforms.length ? platforms : [...DEFAULT_SETTINGS.platforms],
    roleCategories,
    commonLocations: textArray(base.commonLocations),
    commonDirectors: textArray(base.commonDirectors),
    commonPhotographers: textArray(base.commonPhotographers),
    commonProductionFacilities: textArray(base.commonProductionFacilities),
    commonRdFacilities: textArray(base.commonRdFacilities),
    commonOperationalFacilities: textArray(base.commonOperationalFacilities),
    commonAudioFacilities: textArray(base.commonAudioFacilities),
    commonBusinessFacilities: textArray(base.commonBusinessFacilities),
    customRoleOptions,
    projectTemplates: normalizeTemplateList(base.projectTemplates),
    access: normalizeAccessConfig(base.access, { preserve: true }),
    webhook: normalizeWebhookConfig(base.webhook),
    apiReadOnly: typeof base.apiReadOnly === 'boolean' ? base.apiReadOnly : false
  };
}

function normalizeScheduleList(rawSchedules, options = {}) {
  const usedProjectIds = new Set();
  if (Array.isArray(rawSchedules)) {
    return rawSchedules
      .map((schedule, index) => {
        if (!schedule || !isValidDateString(schedule.date)) {
          return null;
        }

        const projects = normalizeProjects(schedule.projects, { reservedIds: [...usedProjectIds], ...options });
        if (projects === null) {
          return null;
        }
        projects.forEach((project) => usedProjectIds.add(project.id));

        return {
          ...(options.preserve ? Object.fromEntries(Object.entries(schedule).filter(
            ([key]) => !['__proto__', 'prototype', 'constructor'].includes(key))) : {}),
          id: normalizeText(schedule.id, options.preserve ? Infinity : 80) || `${schedule.date}-${index}`,
          date: schedule.date,
          projects
        };
      })
      .filter(Boolean)
      .sort((left, right) => left.date.localeCompare(right.date));
  }

  if (rawSchedules && typeof rawSchedules === 'object') {
    return Object.keys(rawSchedules)
      .filter(isValidDateString)
      .sort()
      .map((date) => ({
        id: date,
        date,
        projects: (() => {
          const projects = normalizeProjects(rawSchedules[date], { reservedIds: [...usedProjectIds], ...options }) || [];
          projects.forEach((project) => usedProjectIds.add(project.id));
          return projects;
        })()
      }));
  }

  return [];
}

function normalizeVersionData(rawVersion) {
  const base = rawVersion && typeof rawVersion === 'object' ? rawVersion : {};
  return {
    version: normalizeText(base.version, 40) || APP_VERSION,
    createDate: normalizeText(base.createDate, 20) || APP_CREATE_DATE,
    buildDate: normalizeText(base.buildDate, 20)
  };
}

function sanitizeSettingsForClient(settings) {
  return {
    projectTypes: settings.projectTypes || DEFAULT_SETTINGS.projectTypes,
    typeColors: settings.typeColors || DEFAULT_SETTINGS.typeColors,
    platforms: settings.platforms || DEFAULT_SETTINGS.platforms,
    roleCategories: settings.roleCategories || DEFAULT_ROLE_CATEGORIES,
    commonLocations: settings.commonLocations || [],
    commonDirectors: settings.commonDirectors || [],
    commonPhotographers: settings.commonPhotographers || [],
    commonProductionFacilities: settings.commonProductionFacilities || [],
    commonRdFacilities: settings.commonRdFacilities || [],
    commonOperationalFacilities: settings.commonOperationalFacilities || [],
    commonAudioFacilities: settings.commonAudioFacilities || [],
    commonBusinessFacilities: settings.commonBusinessFacilities || [],
    customRoleOptions: settings.customRoleOptions || {},
    projectTemplates: settings.projectTemplates || [],
    access: {
      shareEnabled: Boolean(settings.access && settings.access.shareEnabled),
      sharePath: (settings.access && settings.access.sharePath) || 'canbox'
    },
    webhook: {
      enabled: Boolean(settings.webhook && settings.webhook.enabled),
      configured: Boolean(settings.webhook && settings.webhook.url),
      platform: (settings.webhook && settings.webhook.platform) || 'custom',
      dailyTemplate: (settings.webhook && settings.webhook.dailyTemplate) || '',
      weeklyTemplate: (settings.webhook && settings.webhook.weeklyTemplate) || ''
    },
    apiReadOnly: typeof settings.apiReadOnly === 'boolean' ? settings.apiReadOnly : false
  };
}

function sanitizeAccessForClient(settings, baseUrl = '') {
  const access = normalizeAccessConfig(settings.access, { preserve: true });
  return {
    editPasswordEnabled: Boolean(access.editPasswordHash),
    shareEnabled: access.shareEnabled,
    shareToken: access.shareToken,
    sharePath: access.sharePath || 'canbox',
    shareUrl: access.shareEnabled && access.sharePath
      ? `${baseUrl}/${access.sharePath}${access.shareToken ? `?token=${encodeURIComponent(access.shareToken)}` : ''}`
      : ''
  };
}

function normalizeBackupPayload(rawBackup) {
  if (!rawBackup || typeof rawBackup !== 'object') {
    throw new Error('备份文件格式无效');
  }

  return {
    settings: normalizeSettingsPayload(rawBackup.settings),
    schedules: normalizeScheduleList(rawBackup.schedules),
    version: normalizeVersionData(rawBackup.version)
  };
}

function wrapStructuredData(data) {
  return {
    schemaVersion: SCHEMA_VERSION,
    data
  };
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    // Pad the shorter buffer to avoid length leakage
    const maxLen = Math.max(bufA.length, bufB.length);
    const paddedA = Buffer.alloc(maxLen, 0);
    const paddedB = Buffer.alloc(maxLen, 0);
    bufA.copy(paddedA);
    bufB.copy(paddedB);
    return crypto.timingSafeEqual(paddedA, paddedB);
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  DEFAULT_ROLE_CATEGORIES,
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  generateId,
  hashPassword,
  verifyPassword,
  isValidDateString,
  normalizeAccessConfig,
  normalizeBackupPayload,
  normalizeProject,
  normalizeProjects,
  normalizePersonnelValue,
  splitPersonnelNames,
  normalizeRoleCategories,
  normalizeScheduleList,
  normalizeSettingsPayload,
  normalizeTemplate,
  normalizeTemplateList,
  normalizeText,
  normalizeTextArray,
  normalizeVersionData,
  sanitizeAccessForClient,
  sanitizeSettingsForClient,
  timingSafeEqual,
  wrapStructuredData
};
