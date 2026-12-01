/**
 * 人员冲突检测路由
 * GET /api/schedules/conflicts?start=&end=
 */

const express = require('express');
const logger = require('../logger');
const { detectConflicts } = require('../services/conflictService');
const { isValidDateString } = require('../utils/normalize');

function createConflictRouter({ store }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    try {
      const { start, end } = req.query;
      if (!isValidDateString(start) || !isValidDateString(end) || end < start
        || Date.parse(end) - Date.parse(start) > 366 * 86400000) {
        return res.status(400).json({ message: '需要 start 和 end 参数' });
      }

      const conflicts = detectConflicts(store.readSchedules() || [], store.readSettings(), start, end);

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
