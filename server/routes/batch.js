/**
 * 批量操作路由
 * POST /api/schedules/batch
 */

const express = require('express');
const logger = require('../logger');
const { addHistoryRecord } = require('../utils/historyHelper');
const { isValidDateString, generateId } = require('../utils/normalize');

const statusValues = ['待确认', '已确认', '已完成', '取消'];
const actionLabels = { delete: '删除', move: '移动', updateStatus: '更新状态' };

function createBatchRouter({ requireEditAccess, sendUpdateToClients, store }) {
  const router = express.Router();

  function requireBatchEditAccess(req, res, next) {
    // 移动卡片只改变日期归属，是日常高频操作；其余批量修改仍需要编辑密码。
    if (req.body && req.body.action === 'move') return next();
    return requireEditAccess(req, res, next);
  }

  router.post('/', requireBatchEditAccess, (req, res) => {
    try {
      const { action, projectIds, params } = req.body || {};

      if (!action || !Array.isArray(projectIds) || projectIds.length === 0) {
        return res.status(400).json({ message: '缺少必要参数: action, projectIds' });
      }

      const selectedIds = new Set(projectIds.filter(id => typeof id === 'string' && id));
      if (selectedIds.size === 0 || selectedIds.size > 500) {
        return res.status(400).json({ message: 'projectIds 数量或格式无效' });
      }
      if (!Object.hasOwn(actionLabels, action)) return res.status(400).json({ message: `不支持的操作: ${action}` });
      const { expectedSourceDate, targetDate, status } = params || {};
      if (action === 'move' && (!isValidDateString(targetDate)
        || (expectedSourceDate !== undefined && !isValidDateString(expectedSourceDate)))) {
        return res.status(400).json({ message: '移动操作需要有效的目标及来源日期 (YYYY-MM-DD)' });
      }
      if (action === 'updateStatus' && !statusValues.includes(status)) {
        return res.status(400).json({ message: '无效的状态值' });
      }

      const result = store.db.transaction(() => {
        const all = store.readSchedules();
        const beforeSchedules = Object.fromEntries(all.map(({ date, projects }) => [date, projects]));
        const changes = [];
        let affected = 0;
        const moved = [];

        if (action === 'move' && expectedSourceDate !== undefined) {
          const source = beforeSchedules[expectedSourceDate] || [];
          const present = source.filter(project => selectedIds.has(project.id));
          if (present.length !== selectedIds.size) {
            return { conflict: { code: 'SCHEDULE_CONFLICT', message: '所选项目已被移动或删除，请刷新后再试' } };
          }
        }

        for (const day of all) {
          if (action === 'move' && day.date === targetDate) continue;
          const selected = day.projects.filter(project => selectedIds.has(project.id)
            && (action !== 'updateStatus' || project.status !== status));
          if (!selected.length) continue;
          const ids = new Set(selected.map(project => project.id));
          const projects = action === 'updateStatus'
            ? day.projects.map(project => ids.has(project.id) ? { ...project, status } : project)
            : day.projects.filter(project => !ids.has(project.id));
          changes.push({ ...day, projects });
          affected += selected.length;
          if (action === 'move') moved.push(...selected);
        }
        if (moved.length) {
          const target = all.find(day => day.date === targetDate) || { date: targetDate, id: generateId('sch'), projects: [] };
          if (target.projects.length + moved.length > 500) {
            return { conflict: { message: '目标日期项目数量已达到上限（500），本次没有移动' } };
          }
          changes.push({ ...target, projects: [...target.projects, ...moved] });
        }
        if (changes.length) {
          store.writeChangedScheduleDates(changes);
          addHistoryRecord(store, req, 'schedule', `${actionLabels[action]}项目`,
            `${actionLabels[action]} ${affected} 个项目，影响日期：${changes.map(day => day.date).join('、')}`,
            '', targetDate || (changes.length === 1 ? changes[0].date : null), { required: true });
        }
        const schedules = Object.fromEntries(store.readSchedules().map(({ date, projects }) => [date, projects]));
        return { affected, beforeSchedules, schedules, changedDates: changes.map(day => day.date) };
      }).immediate();

      if (result.conflict) return res.status(409).json(result.conflict);
      if (result.affected) sendUpdateToClients({ type: 'batch', action, affected: result.affected });
      res.json({ success: true, ...result, message: `已${actionLabels[action]} ${result.affected} 个项目` });
    } catch (err) {
      logger.error(err, '批量操作失败');
      res.status(500).json({ message: '批量操作失败' });
    }
  });

  return router;
}

module.exports = { createBatchRouter };
