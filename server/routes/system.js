const express = require('express');

const { APP_CREATE_DATE, APP_VERSION, BUILD_DATE } = require('../config');
const { asyncHandler } = require('../middleware/asyncHandler');

function createSystemRouter({ backupService, requireAdminPassword, store }) {
  const router = express.Router();
  const startedAt = new Date();

  router.get('/version', (req, res) => {
    const version = store.readVersion();
    res.json({
      version: APP_VERSION,
      createDate: version.createDate || APP_CREATE_DATE,
      buildDate: BUILD_DATE
    });
  });

  router.get('/endpoints', (req, res) => {
    const protocol = req.protocol;
    const host = req.get('host');
    const base = `${protocol}://${host}`;
    const endpoints = [
      { method: 'GET', path: '/api/health', description: '健康检查（服务状态/运行时间）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/ready', description: '就绪检查（数据库/数据目录/备份目录）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/admin/diagnostics', description: '运行诊断（数据库/存储/备份/数据统计）', auth: '管理员密码', perm: 'readonly' },
      { method: 'GET', path: '/api/version', description: '版本信息（版本号/构建日期）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/endpoints', description: 'API 接口列表（本页数据源）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/schedules', description: '获取排期数据（按日期范围查询）', auth: '无', perm: 'readonly' },
      { method: 'POST', path: '/api/schedules/projects', description: '向指定日期追加新项目', auth: '无', perm: 'write' },
      { method: 'POST', path: '/api/schedules', description: '整日保存/编辑排期项目', auth: '编辑密码', perm: 'write' },
      { method: 'GET', path: '/api/schedules/search', description: '搜索排期（关键词/类型/状态）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/schedules/conflicts', description: '冲突检测（同一人同天多项目）', auth: '无', perm: 'readonly' },
      { method: 'POST', path: '/api/schedules/batch', description: '批量操作（移动免密；删除/状态更新需编辑密码）', auth: '按动作', perm: 'write' },
      { method: 'GET', path: '/api/statistics', description: '统计数据（项目数/人员/类型分布）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/calendar', description: 'iCal 日历订阅（Apple/Google/Outlook）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/export/json', description: 'JSON 格式导出全部排期', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/export/excel', description: 'CSV 格式导出排期（Excel 可打开）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/settings', description: '获取系统设置（人员/平台/模板等）', auth: '无', perm: 'readonly' },
      { method: 'GET', path: '/api/share/bootstrap', description: '独立只读工作台数据（需分享路径/令牌）', auth: '分享访问', perm: 'readonly' },
      { method: 'GET', path: '/api/share/events', description: '只读工作台实时失效通知', auth: '分享访问', perm: 'readonly' },
      { method: 'POST', path: '/api/settings', description: '更新系统设置', auth: '编辑密码', perm: 'write' },
      { method: 'GET', path: '/api/settings/access', description: '获取访问控制设置（密码/分享）', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/settings/access', description: '更新访问控制设置', auth: '管理员密码', perm: 'write' },
      { method: 'GET', path: '/api/settings/api-access', description: '获取 API 只读状态', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/settings/api-access', description: '更新 API 只读状态', auth: '管理员密码', perm: 'write' },
      { method: 'GET', path: '/api/settings/webhook-config', description: '获取 Webhook 配置', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/settings/webhook-config', description: '更新 Webhook 配置', auth: '管理员密码', perm: 'write' },
      { method: 'GET', path: '/api/settings/templates', description: '获取项目模板列表', auth: '无', perm: 'readonly' },
      { method: 'POST', path: '/api/settings/templates', description: '创建/更新项目模板', auth: '编辑密码', perm: 'write' },
      { method: 'DELETE', path: '/api/settings/templates/:id', description: '删除项目模板', auth: '编辑密码', perm: 'write' },
      { method: 'GET', path: '/api/history', description: '操作历史记录（排期/设置/系统/错误/访问）', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/backup', description: '创建数据备份', auth: '管理员密码', perm: 'write' },
      { method: 'GET', path: '/api/backups', description: '列出备份', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/restore', description: '从服务端备份恢复数据', auth: '管理员密码', perm: 'write' },
      { method: 'GET', path: '/api/backups/export', description: '导出完整校验备份', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/backups/inspect', description: '校验上传的备份', auth: '管理员密码', perm: 'readonly' },
      { method: 'POST', path: '/api/backups/import', description: '导入并原子恢复上传备份', auth: '管理员密码', perm: 'write' },
      { method: 'DELETE', path: '/api/backups', description: '删除指定备份', auth: '管理员密码', perm: 'write' },
      { method: 'POST', path: '/api/webhook/test', description: '测试 Webhook', auth: '管理员密码', perm: 'write' },
      { method: 'POST', path: '/api/webhook/push/daily', description: '推送日排期', auth: '管理员密码', perm: 'write' },
      { method: 'POST', path: '/api/webhook/push/weekly', description: '推送周排期', auth: '管理员密码', perm: 'write' },
    ];
    
    const settings = store.readSettings();
    res.json({
      baseUrl: base,
      apiReadOnly: Boolean(settings && settings.apiReadOnly),
      endpoints: endpoints.map(e => ({ ...e, url: base + e.path }))
    });
  });

  router.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      version: APP_VERSION,
      uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
      startedAt: startedAt.toISOString()
    });
  });

  router.get('/ready', asyncHandler(async (req, res) => {
    const readiness = await store.getReadinessStatus();
    res.status(readiness.ready ? 200 : 503).json({
      status: readiness.ready ? 'ready' : 'not_ready',
      version: APP_VERSION,
      checks: readiness.checks
    });
  }));

  router.get('/admin/diagnostics', requireAdminPassword, asyncHandler(async (req, res) => {
    const [storeDiagnostics, backupStatus] = await Promise.all([
      store.getDiagnostics(),
      backupService.getStatus()
    ]);
    res.json({
      status: storeDiagnostics.readiness.ready ? 'ok' : 'degraded',
      version: APP_VERSION,
      uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
      startedAt: startedAt.toISOString(),
      ...storeDiagnostics,
      backups: backupStatus
    });
  }));

  return router;
}

module.exports = { createSystemRouter };
