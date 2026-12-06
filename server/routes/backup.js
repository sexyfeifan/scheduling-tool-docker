const express = require('express');

const { asyncHandler } = require('../middleware/asyncHandler');
const { timingSafeEqual } = require('../utils/normalize');
const { addHistoryRecord } = require('../utils/historyHelper');

function createBackupRouter({ backupPassword, backupService, requireAdminPassword, requireEditAccess, sendUpdateToClients, store }) {
  const router = express.Router();

  router.post('/verify-password', (req, res) => {
    const password = req.body && req.body.password;
    if (!password) {
      return res.status(400).json({ valid: false, message: '请输入密码' });
    }
    const valid = timingSafeEqual(password, backupPassword);
    res.locals.adminPasswordVerified = valid;
    if (valid) {
      addHistoryRecord(store, req, 'access', '密码验证', '管理员密码验证成功');
    } else {
      addHistoryRecord(store, req, 'access', '密码验证失败', '管理员密码验证失败');
    }
    res.json({ valid });
  });

  router.post('/backup', requireAdminPassword, asyncHandler(async (req, res) => {
    const result = await backupService.createBackup();
    res.json({
      message: '备份成功',
      backupPath: result.backupPath,
      warning: result.warning,
      backups: result.backups
    });
  }));

  router.get('/backups', requireAdminPassword, asyncHandler(async (req, res) => {
    res.json(await backupService.listBackups());
  }));

  router.get('/backups/status', requireAdminPassword, asyncHandler(async (req, res) => res.json(await backupService.getStatus())));
  router.post('/backups/verify', requireAdminPassword, asyncHandler(async (req, res) => {
    if (!req.body?.backup) return res.status(400).json({ message: '请提供需要演练恢复的备份' });
    res.json(await backupService.verifyDocument(req.body.backup));
  }));

  router.post('/restore', requireAdminPassword, asyncHandler(async (req, res) => {
    if (!req.body || !req.body.backupPath) {
      return res.status(400).json({ message: '请选择要恢复的备份' });
    }

    const restored = await backupService.restoreBackup(req.body.backupPath);
    sendUpdateToClients({ type: 'restoreComplete' });
    res.json({ message: '恢复成功', summary: restored.summary, warnings: restored.warnings });
  }));

  router.delete('/backups', requireAdminPassword, asyncHandler(async (req, res) => {
    if (!req.body || !req.body.backupPath) {
      return res.status(400).json({ message: '请指定要删除的备份' });
    }

    await backupService.deleteBackup(req.body.backupPath);
    res.json({ message: '备份已删除', backups: await backupService.listBackups() });
  }));

  router.get('/backups/export', requireAdminPassword, (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=scheduling-tool-backup.json');
    res.json(backupService.exportBackupDocument('download'));
  });

  router.post('/backups/inspect', requireAdminPassword, asyncHandler(async (req, res) => {
    if (!req.body || (!req.body.backup && !req.body.backupPath)) {
      return res.status(400).json({ message: '缺少备份数据' });
    }
    const inspected = req.body.backupPath ? await backupService.inspectBackupPath(req.body.backupPath)
      : require('../services/backupFormat').inspectBackupDocument(req.body.backup);
    res.json({
      backupFormatVersion: inspected.backupFormatVersion,
      createdAt: inspected.createdAt,
      dataSchemaVersion: inspected.dataSchemaVersion,
      sourceAppVersion: inspected.sourceAppVersion,
      summary: inspected.summary,
      dateRange: { start: inspected.payload.schedules[0]?.date || null, end: inspected.payload.schedules.at(-1)?.date || null },
      warnings: inspected.warnings
    });
  }));

  router.post('/backups/import', requireAdminPassword, asyncHandler(async (req, res) => {
    if (!req.body || !req.body.backup) {
      return res.status(400).json({ message: '缺少备份数据' });
    }
    const restored = await backupService.restorePayload(req.body.backup);
    sendUpdateToClients({ type: 'restoreComplete' });
    res.json({ message: '导入并恢复成功', summary: restored.summary, warnings: restored.warnings });
  }));

  router.get('/backups/:folder/:file', requireAdminPassword, asyncHandler(async (req, res) => {
    if (req.params.file !== 'backup.json') return res.status(400).json({ message: '无效的备份文件' });
    const data = await backupService.readBackupPayload(`/backups/${req.params.folder}/backup.json`);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename=backup.json');
    res.json(data);
  }));

  router.get('/admin/snapshot', requireAdminPassword, (req, res) => {
    const snapshot = store.createSnapshot();
    res.json({
      schedulesCount: snapshot.schedules.length,
      projectsCount: snapshot.schedules.reduce((sum, s) => sum + s.projects.length, 0),
      templatesCount: snapshot.settings.projectTemplates.length
    });
  });

  return router;
}

module.exports = { createBackupRouter };
