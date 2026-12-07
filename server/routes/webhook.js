const express = require('express');
const { createWebhookService } = require('../services/webhookService');
const { isValidDateString } = require('../utils/normalize');

function createWebhookRouter({ requireAdminPassword, store }) {
  const router = express.Router();
  const webhookService = createWebhookService();
  function respond(res, result, message) {
    if (result.success) return res.json({ message, statusCode: result.statusCode });
    return res.status(502).json({
      message: result.message,
      statusCode: result.statusCode,
      providerCode: result.providerCode
    });
  }

  // 测试 webhook 连通性
  router.post('/test', requireAdminPassword, async (req, res) => {
    try {
      const settings = store.readSettings();
      const webhook = settings.webhook || {};
      if (!webhook.enabled || !webhook.url) {
        return res.status(400).json({ message: 'Webhook 未启用或未配置 URL' });
      }
      const result = await webhookService.testWebhook(webhook.url, webhook.platform);
      respond(res, result, '测试成功，Webhook 连通正常');
    } catch {
      res.status(502).json({ message: '无法完成 Webhook 推送，请检查配置' });
    }
  });

  // 推送日通告
  router.post('/push/daily', requireAdminPassword, async (req, res) => {
    try {
      const settings = store.readSettings();
      const webhook = settings.webhook || {};
      if (!webhook.enabled || !webhook.url) {
        return res.status(400).json({ message: 'Webhook 未启用或未配置 URL' });
      }

      const { date } = req.body || {};
      if (!isValidDateString(date)) {
        return res.status(400).json({ message: '请指定有效的推送日期' });
      }

      const daySchedule = store.readScheduleByDate(date);
      if (!daySchedule || !daySchedule.projects || daySchedule.projects.length === 0) {
        return res.status(404).json({ message: `${date} 没有排期项目` });
      }

      const result = await webhookService.pushDailyNotice(
        webhook.url, webhook.platform, date, daySchedule.projects, webhook.dailyTemplate
      );
      respond(res, result, '日通告推送成功');
    } catch {
      res.status(502).json({ message: '无法完成 Webhook 推送，请检查配置' });
    }
  });

  // 推送周通告
  router.post('/push/weekly', requireAdminPassword, async (req, res) => {
    try {
      const settings = store.readSettings();
      const webhook = settings.webhook || {};
      if (!webhook.enabled || !webhook.url) {
        return res.status(400).json({ message: 'Webhook 未启用或未配置 URL' });
      }

      const { startDate, endDate } = req.body || {};
      if (!isValidDateString(startDate) || !isValidDateString(endDate) || endDate < startDate) {
        return res.status(400).json({ message: '请指定有效且按顺序排列的推送起止日期' });
      }

      const schedules = store.readSchedules({ startDate, endDate });
      const scheduleMap = {};
      schedules.forEach(s => { scheduleMap[s.date] = s.projects; });

      const result = await webhookService.pushWeeklyNotice(
        webhook.url, webhook.platform, startDate, endDate, scheduleMap, webhook.weeklyTemplate
      );
      respond(res, result, '周通告推送成功');
    } catch {
      res.status(502).json({ message: '无法完成 Webhook 推送，请检查配置' });
    }
  });

  // 获取默认模板
  router.get('/templates', requireAdminPassword, (req, res) => {
    res.json({
      daily: webhookService.DEFAULT_DAILY_TEMPLATE,
      weekly: webhookService.DEFAULT_WEEKLY_TEMPLATE,
      platforms: Object.entries(webhookService.PLATFORM_PRESETS).map(([key, val]) => ({
        key, name: val.name
      })),
      presets: webhookService.TEMPLATE_PRESETS
    });
  });

  return router;
}

module.exports = { createWebhookRouter };
