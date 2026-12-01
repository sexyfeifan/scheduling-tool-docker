/**
 * 数据导出路由
 * GET /api/export/json   - JSON 完整备份
 * GET /api/export/excel  - Excel 排期报表
 */

const express = require('express');
const logger = require('../logger');
const { APP_VERSION } = require('../config');
const { sanitizeSettingsForClient } = require('../utils/normalize');
const { getStoredRoleValue, getRoleDefinitions } = require('../../shared/personnel.mjs');
const { getProjectWorkflow, workflowSummary } = require('../../shared/workflow.mjs');

function createExportRouter({ store }) {
  const router = express.Router();

  // JSON 完整导出
  router.get('/json', (req, res) => {
    try {
      const schedules = store.readSchedules() || [];
      const settings = store.readSettings();

      const exportData = {
        version: APP_VERSION,
        exportedAt: new Date().toISOString(),
        schedules: schedules.map(s => ({
          date: s.date,
          projects: s.projects
        })),
        settings: sanitizeSettingsForClient(settings)
      };

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', downloadDisposition(`排期备份_${formatDate(new Date())}.json`, `schedule-export-${formatDate(new Date())}.json`));
      res.json(exportData);
    } catch (err) {
      logger.error(err, 'JSON 导出失败');
      res.status(500).json({ message: '导出失败' });
    }
  });

  // Excel 导出（纯文本 CSV 格式，前端可转为 xlsx）
  router.get('/excel', (req, res) => {
    try {
      const { start, end } = req.query;
      const allSchedules = store.readSchedules() || [];

      // 按日期范围过滤
      let filtered = allSchedules;
      if (start) filtered = filtered.filter(s => s.date >= start);
      if (end) filtered = filtered.filter(s => s.date <= end);

      // 生成 CSV（Excel 兼容）
      const BOM = '\uFEFF'; // UTF-8 BOM for Excel
      const extraRoles = getRoleDefinitions(store.readSettings()).filter(role => !['director', 'photographer', 'production'].includes(role.key));
      const headers = ['日期', '项目名称', '类型', '场地', '导演', '摄影师', '制片', '状态', '开始时间'];
      const rows = [[...headers, ...extraRoles.map(role => role.label), '发布渠道', '拍摄方向', '结束时间', '项目负责人', '截止日期', '制作节点完成数', '制作流程JSON'].map(csvEscape).join(',')];

      filtered.forEach(item => {
        (item.projects || []).forEach(proj => {
          rows.push([
            item.date,
            csvEscape(proj.name),
            csvEscape(proj.type || ''),
            csvEscape(proj.location || ''),
            csvEscape(getStoredRoleValue(proj, 'director')),
            csvEscape(getStoredRoleValue(proj, 'photographer')),
            csvEscape(getStoredRoleValue(proj, 'production')),
            csvEscape(proj.status || ''),
            csvEscape(proj.startTime || ''),
            ...extraRoles.map(role => csvEscape(getStoredRoleValue(proj, role.key))),
            csvEscape((proj.platforms || []).join('、')), csvEscape((proj.orientations || []).join('、')),
            csvEscape(proj.endTime), csvEscape(workflowSummary(proj).owner), csvEscape(workflowSummary(proj).dueDate),
            csvEscape(`${workflowSummary(proj).done}/${workflowSummary(proj).total}`), csvEscape(JSON.stringify(getProjectWorkflow(proj)))
          ].join(','));
        });
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', downloadDisposition(`排期报表_${formatDate(new Date())}.csv`, `schedule-report-${formatDate(new Date())}.csv`));
      res.send(BOM + rows.join('\n'));
    } catch (err) {
      logger.error(err, 'Excel 导出失败');
      res.status(500).json({ message: '导出失败' });
    }
  });

  return router;
}

function downloadDisposition(displayName, asciiName) {
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(displayName)}`;
}

function formatDate(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

function csvEscape(str) {
  const raw = String(str || '');
  const s = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw;
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

module.exports = { createExportRouter };
