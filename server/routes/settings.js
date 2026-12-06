const express = require('express');

const {
  generateId,
  hashPassword,
  normalizeAccessConfig,
  normalizeSettingsPayload,
  normalizeTemplate,
  sanitizeAccessForClient,
  sanitizeSettingsForClient
} = require('../utils/normalize');
const { addHistoryRecord } = require('../utils/historyHelper');

function createSettingsRouter({ baseUrlFromRequest, requireAdminPassword, requireEditAccess, store, sendUpdateToClients }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    res.json({ ...sanitizeSettingsForClient(store.readSettings()), settingsRevision: store.getSettingsRevision() });
  });

  router.post('/', requireEditAccess, (req, res) => {
    const result = store.db.transaction(() => {
      const { expectedRevision, settingsRevision: _settingsRevision, ...patch } = req.body || {};
      if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision !== store.getSettingsRevision())) return null;
      const currentSettings = store.readSettings();
      const nextSettings = normalizeSettingsPayload({
        ...currentSettings,
        ...patch,
        access: currentSettings.access,
        webhook: currentSettings.webhook,
        apiReadOnly: currentSettings.apiReadOnly
      });

      store.writeSettings(nextSettings);
      return nextSettings;
    }).immediate();
    if (!result) return res.status(409).json({ code: 'SETTINGS_CONFLICT', message: '设置已在其他页面更新，当前草稿仍保留；请加载最新设置后重新修改' });
    addHistoryRecord(store, req, 'settings', '保存设置', '保存系统设置');
    sendUpdateToClients({ type: 'settingsUpdate', settings: sanitizeSettingsForClient(result) });
    res.json({ message: '设置已保存', settingsRevision: store.getSettingsRevision() });
  });

  router.get('/access', requireAdminPassword, (req, res) => {
    const settings = store.readSettings();
    res.json(sanitizeAccessForClient(settings, baseUrlFromRequest(req)));
  });

  router.post('/access', requireAdminPassword, (req, res) => {
    const settings = store.readSettings();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const currentAccess = settings.access || {};
    const access = normalizeAccessConfig({
      ...currentAccess,
      shareEnabled: Object.prototype.hasOwnProperty.call(body, 'shareEnabled')
        ? body.shareEnabled
        : currentAccess.shareEnabled,
      shareToken: Object.prototype.hasOwnProperty.call(body, 'shareToken')
        ? body.shareToken
        : currentAccess.shareToken,
      sharePath: Object.prototype.hasOwnProperty.call(body, 'sharePath')
        ? body.sharePath
        : currentAccess.sharePath
    });

    if (body.clearEditPassword === true) {
      access.editPasswordHash = '';
    } else if (typeof body.editPassword === 'string' && body.editPassword) {
      if (body.editPassword.length < 8) {
        return res.status(400).json({ message: '编辑密码至少需要 8 个字符' });
      }
      access.editPasswordHash = hashPassword(body.editPassword);
    }

    const nextSettings = { ...settings, access };
    store.writeSettings(nextSettings);
    addHistoryRecord(store, req, 'settings', '保存访问控制', '保存访问控制设置');
    res.json({
      message: '访问控制已保存',
      access: sanitizeAccessForClient(nextSettings, baseUrlFromRequest(req))
    });
  });

  router.get('/api-access', requireAdminPassword, (req, res) => {
    const settings = store.readSettings();
    res.json({ apiReadOnly: Boolean(settings.apiReadOnly) });
  });

  router.post('/api-access', requireAdminPassword, (req, res) => {
    const settings = store.readSettings();
    const nextSettings = {
      ...settings,
      apiReadOnly: Boolean(req.body && req.body.apiReadOnly)
    };
    store.writeSettings(nextSettings);
    addHistoryRecord(store, req, 'settings', '保存 API 设置', `API 只读模式: ${nextSettings.apiReadOnly ? '开启' : '关闭'}`);
    sendUpdateToClients({ type: 'settingsUpdate', settings: sanitizeSettingsForClient(nextSettings) });
    res.json({ message: 'API 设置已保存', apiReadOnly: nextSettings.apiReadOnly });
  });

  router.get('/webhook-config', requireAdminPassword, (req, res) => {
    res.json(store.readSettings().webhook || {});
  });

  router.post('/webhook-config', requireAdminPassword, (req, res) => {
    const settings = store.readSettings();
    const normalized = normalizeSettingsPayload({
      ...settings,
      webhook: req.body && req.body.webhook
    });
    store.writeSettings(normalized);
    addHistoryRecord(store, req, 'settings', '保存 Webhook', '更新 Webhook 设置');
    res.json({ message: 'Webhook 设置已保存', webhook: normalized.webhook });
  });

  router.get('/templates', (req, res) => {
    const settings = store.readSettings();
    res.json(settings.projectTemplates || []);
  });

  router.post('/templates', requireEditAccess, (req, res) => {
    const settings = store.readSettings();
    const template = normalizeTemplate({
      id: req.body && req.body.id ? req.body.id : generateId('template'),
      name: req.body && req.body.name,
      defaults: req.body && req.body.defaults
    });

    if (!template.name) {
      return res.status(400).json({ message: '模板名称不能为空' });
    }

    const nextTemplates = [...(settings.projectTemplates || [])];
    const existingIndex = nextTemplates.findIndex((item) => item.id === template.id);
    if (existingIndex >= 0) {
      nextTemplates[existingIndex] = template;
    } else {
      nextTemplates.push(template);
    }

    const nextSettings = { ...settings, projectTemplates: nextTemplates };
    store.writeSettings(nextSettings);
    addHistoryRecord(store, req, 'settings', '保存模板', `保存项目模板: ${template.name}`);
    sendUpdateToClients({ type: 'templateUpdate', templates: nextTemplates });
    res.json({ message: '模板已保存', template });
  });

  router.delete('/templates/:id', requireEditAccess, (req, res) => {
    const settings = store.readSettings();
    const nextTemplates = (settings.projectTemplates || []).filter((item) => item.id !== req.params.id);

    if (nextTemplates.length === (settings.projectTemplates || []).length) {
      return res.status(404).json({ message: '模板不存在' });
    }

    const nextSettings = { ...settings, projectTemplates: nextTemplates };
    store.writeSettings(nextSettings);
    addHistoryRecord(store, req, 'settings', '删除模板', `删除项目模板: ${req.params.id}`);
    sendUpdateToClients({ type: 'templateUpdate', templates: nextTemplates });
    res.json({ message: '模板已删除' });
  });

  return router;
}

module.exports = { createSettingsRouter };
