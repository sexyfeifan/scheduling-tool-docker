const express = require('express');
const logger = require('../logger');

const { asyncHandler } = require('../middleware/asyncHandler');
const { timingSafeEqual } = require('../utils/normalize');
const { addHistoryRecord } = require('../utils/historyHelper');
const { inspectBackupDocument } = require('../services/backupFormat');
const { CHUNK_BYTES } = require('../services/backupUploads');

function previewSummary(inspected) {
  return {
    backupFormatVersion: inspected.backupFormatVersion,
    createdAt: inspected.createdAt,
    dataSchemaVersion: inspected.dataSchemaVersion,
    sourceAppVersion: inspected.sourceAppVersion,
    summary: inspected.summary,
    dateRange: { start: inspected.payload.schedules[0]?.date || null, end: inspected.payload.schedules.at(-1)?.date || null },
    warnings: inspected.warnings,
    checksumVerified: inspected.backupFormatVersion > 0
  };
}

function createBackupRouter({ backupPassword, backupService, backupUploads, requireAdminPassword, requireEditAccess, sendUpdateToClients, store }) {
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
      : inspectBackupDocument(req.body.backup);
    res.json(previewSummary(inspected));
  }));

  router.post('/backups/uploads', requireAdminPassword, asyncHandler(async (req, res) => {
    res.status(201).json(await backupUploads.start(req.body?.size));
  }));

  router.put('/backups/uploads/:id', requireAdminPassword,
    express.raw({ type: 'application/octet-stream', limit: CHUNK_BYTES, inflate: false }),
    asyncHandler(async (req, res) => {
      const offset = typeof req.query.offset === 'string' && /^\d+$/.test(req.query.offset) ? Number(req.query.offset) : NaN;
      res.json(await backupUploads.append(req.params.id, offset, req.body));
    }));

  router.post('/backups/uploads/:id/inspect', requireAdminPassword, asyncHandler(async (req, res) => {
    res.json(await backupUploads.read(req.params.id, document => previewSummary(inspectBackupDocument(document))));
  }));

  router.post('/backups/uploads/:id/restore', requireAdminPassword, asyncHandler(async (req, res) => {
    const restored = await backupUploads.read(req.params.id, (document, expectedEpoch) =>
      backupService.restorePayload(document, { expectedEpoch }), { restore: true });
    sendUpdateToClients({ type: 'restoreComplete' });
    res.json({ message: '导入并恢复成功', summary: restored.summary, warnings: restored.warnings });
  }));

  router.delete('/backups/uploads/:id', requireAdminPassword, asyncHandler(async (req, res) => {
    await backupUploads.cancel(req.params.id);
    res.status(204).end();
  }));

  router.use('/backups/uploads', (error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === 'ENOSPC') return res.status(507).json({ message: '临时存储空间不足，未恢复数据' });
    const status = error.status || (/无效|不支持|校验|损坏|缺少|不一致/.test(error.message) ? 400 : 500);
    if (status >= 500) logger.error({ err: error }, '处理临时备份失败');
    const message = status === 413 && error.type === 'entity.too.large' ? '备份分片超过 1 MiB'
      : status >= 500 ? '处理临时备份失败，请查看服务日志' : error.message;
    res.status(status).json({ message });
  });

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
