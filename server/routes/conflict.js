/**
 * 人员冲突检测路由
 * GET /api/schedules/conflicts?start=&end=
 */

const express = require('express');
const logger = require('../logger');
const { getProjectPeople } = require('../../shared/personnel.mjs');

function createConflictRouter({ store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    try {
      const { start, end } = req.query;
      if (!start || !end) {
        return res.status(400).json({ message: '需要 start 和 end 参数' });
      }

      const allSchedules = store.readSchedules() || [];
      const filtered = allSchedules.filter(s => s.date >= start && s.date <= end);

      // 按人员+日期分组
      const personSchedule = new Map(); // "name|role|date" -> [projects]

      const settings = store.readSettings();

      filtered.forEach(item => {
        (item.projects || []).forEach(proj => {
          if (proj.status === '取消') return;
          getProjectPeople(proj, settings).forEach(({ name, roleLabel }) => {
              const key = `${name}|${item.date}`;
              if (!personSchedule.has(key)) {
                personSchedule.set(key, { name, role: roleLabel, date: item.date, projects: [] });
              }
              if (personSchedule.get(key).projects.some(item => item.id === proj.id)) return;
              personSchedule.get(key).projects.push({
                id: proj.id,
                name: proj.name,
                startTime: proj.startTime,
                status: proj.status
              });
          });
        });
      });

      // 找出同一人在同一天有多于一个项目的情况
      const conflicts = [];
      personSchedule.forEach(entry => {
        if (entry.projects.length > 1) {
          // 检查时间是否重叠
          const timeSlots = entry.projects
            .map(p => p.startTime || '09:00')
            .sort();

          // 简单判断：同一人同一天有多个项目即为冲突
          conflicts.push({
            person: entry.name,
            role: entry.role,
            date: entry.date,
            count: entry.projects.length,
            projects: entry.projects.map(p => p.name),
            timeSlots,
            severity: entry.projects.length > 2 ? 'high' : 'medium'
            ,kind: 'same-day', message: '同日多项目提醒；尚不能据此判定时间重叠'
          });
        }
      });

      // 按严重程度排序
      conflicts.sort((a, b) => b.count - a.count);

      res.json({
        conflicts,
        total: conflicts.length,
        period: { start, end }
      });
    } catch (err) {
      logger.error(err, '冲突检测失败');
      res.status(500).json({ message: '冲突检测失败' });
    }
  });

  return router;
}

module.exports = { createConflictRouter };
