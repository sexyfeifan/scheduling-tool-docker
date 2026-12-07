/**
 * iCal 日历订阅路由
 * GET /api/calendar?weeks=4 或 ?start=&end=
 */

const express = require('express');
const logger = require('../logger');
const { getTimeWindow } = require('../../shared/workflow.mjs');
const { getProjectPeople } = require('../../shared/personnel.mjs');
const { isValidDateString } = require('../utils/normalize');

function createCalendarRouter({ store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    try {
      const { start, end, weeks } = req.query;
      let startDate, endDate;

      if (start !== undefined || end !== undefined) {
        if (!isValidDateString(start) || !isValidDateString(end) || end < start) {
          return res.status(400).json({ message: '请提供有效且按顺序排列的日历起止日期' });
        }
        startDate = start;
        endDate = end;
      } else {
        const weeksNum = parseInt(weeks, 10) || 4;
        const now = new Date();
        startDate = formatDate(now);
        const futureDate = new Date(now);
        futureDate.setDate(futureDate.getDate() + weeksNum * 7);
        endDate = formatDate(futureDate);
      }

      const schedules = store.readSchedules({ startDate, endDate });
      const icalContent = generateICal(schedules, store.readSettings());

      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="scheduling-tool.ics"');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(icalContent);
    } catch (err) {
      logger.error(err, '生成 iCal 失败');
      res.status(500).json({ message: '生成日历失败' });
    }
  });

  return router;
}

/**
 * 生成 iCal 格式内容
 */
function generateICal(schedules, settings) {
  const timestamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//罐头场//排期系统//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:罐头场排期',
    'X-WR-TIMEZONE:Asia/Shanghai'
  ];

  for (const { date, projects } of schedules) {
    projects.forEach((proj, idx) => {
      const rawTime = typeof proj.startTime === 'string' && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(proj.startTime) ? proj.startTime : '09:00';
      const startTime = rawTime.padStart(5, '0');
      const dtStart = `${date.replace(/-/g, '')}T${startTime.replace(':', '')}00`;

      // 优先使用项目结束时间，缺省时延续两小时默认值。
      const endInstant = getTimeWindow(date, proj)?.end || Date.parse(`${date}T${startTime}:00Z`) + 7200000;
      const dtEnd = new Date(endInstant).toISOString().replace(/[-:]/g, '').slice(0, 15);

      // 状态映射
      const statusMap = {
        '待确认': 'TENTATIVE',
        '已确认': 'CONFIRMED',
        '已完成': 'CONFIRMED',
        '取消': 'CANCELLED'
      };
      const icalStatus = Object.hasOwn(statusMap, proj.status) ? statusMap[proj.status] : 'TENTATIVE';

      const people = new Map();
      for (const { roleKey, roleLabel, name } of getProjectPeople(proj, settings)) {
        if (!people.has(roleKey)) people.set(roleKey, { label: roleLabel, names: [] });
        people.get(roleKey).names.push(name);
      }
      const description = [...people.values()].map(({ label, names }) => `${label}：${names.join('、')}`);
      description.push(`状态：${proj.status || '待确认'}`);

      const uid = `${proj.id || `schedule_${date}_${sanitizeUid(proj.name)}_${idx}`}@scheduling-tool`;

      lines.push('BEGIN:VEVENT');
      lines.push(`DTSTART:${dtStart}`);
      lines.push(`DTEND:${dtEnd}`);
      lines.push(`SUMMARY:${escapeICal(proj.name)}（${escapeICal(proj.type || '-')}）`);
      if (proj.location) lines.push(`LOCATION:${escapeICal(proj.location)}`);
      lines.push(`DESCRIPTION:${escapeICal(description.join('\n'))}`);
      lines.push(`STATUS:${icalStatus}`);
      lines.push(`UID:${escapeICal(uid)}`);
      lines.push(`DTSTAMP:${timestamp}`);
      lines.push('END:VEVENT');
    });
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

function foldLine(line) {
  if (Buffer.byteLength(line) <= 75) return line;
  const parts = [];
  let part = '';
  let bytes = 0;
  for (const character of line) {
    const length = Buffer.byteLength(character);
    if (bytes + length > 75) {
      parts.push(part);
      part = ' ';
      bytes = 1;
    }
    part += character;
    bytes += length;
  }
  parts.push(part);
  return parts.join('\r\n');
}

// ── 工具函数 ──

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function escapeICal(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|[\r\n]/g, '\\n');
}

function sanitizeUid(str) {
  return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
}

module.exports = { createCalendarRouter };
