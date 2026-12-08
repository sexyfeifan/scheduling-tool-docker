const cors = require('cors');
const express = require('express');
const path = require('path');
const rateLimit = require('express-rate-limit');
const cron = require('node-cron');

const { BACKUP_PASSWORD, CLIENT_DIR, CORS_ORIGINS, TRUST_PROXY } = require('./config');
const logger = require('./logger');
const pinoHttp = require('pino-http');
const { securityHeaders } = require('./middleware/securityHeaders');
const { createRequireAdminPassword, createRequireEditAccess, csrfProtection } = require('./middleware/auth');
const { createApiReadOnlyGuard } = require('./middleware/apiReadOnly');
const { createWorkspaceAccess } = require('./middleware/workspaceAccess');
const { createBackupRouter } = require('./routes/backup');
const { createSchedulesRouter } = require('./routes/schedules');
const { createSettingsRouter } = require('./routes/settings');
const { createSystemRouter } = require('./routes/system');
const { createHistoryRouter } = require('./routes/history');
const { createWebhookRouter } = require('./routes/webhook');
const { createCalendarRouter } = require('./routes/calendar');
const { createExportRouter } = require('./routes/export');
const { createBatchRouter } = require('./routes/batch');
const { createSearchRouter } = require('./routes/search');
const { createConflictRouter } = require('./routes/conflict');
const { createStatisticsRouter } = require('./routes/statistics');
const { createShareRouter, resolveShareAccess } = require('./routes/share');
const { createAiRouter } = require('./routes/ai');
const { createBackupService } = require('./services/backupService');
const { createBackupUploads } = require('./services/backupUploads');
const { createSqliteStore } = require('./services/sqliteStore');
const { addHistoryRecord } = require('./utils/historyHelper');
const { sanitizeSettingsForClient } = require('./utils/normalize');

function createApp(options = {}) {
  const app = express();
  const store = options.store || createSqliteStore(options);
  const backupService = createBackupService(store, { replicaDir: options.backupReplicaDir ?? process.env.BACKUP_REPLICA_DIR ?? '',
    onWarning: message => sendUpdateToClients({ type: 'backupStatus', warning: message }) });
  const backupUploads = createBackupUploads(store);
  const backupPassword = options.backupPassword || BACKUP_PASSWORD;
  const corsOrigins = options.corsOrigins !== undefined ? options.corsOrigins : CORS_ORIGINS;
  const trustProxy = options.trustProxy !== undefined ? options.trustProxy : TRUST_PROXY;
  const passwordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.locals.adminPasswordVerified === true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: '请求过于频繁，请稍后再试' }
  });
  const backupLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: '请求过于频繁，请稍后再试' }
  });
  let connectedClients = [];
  let shareClients = [];

  function closeShareClient(client) {
    try {
      client.response.end();
    } catch (error) {
      logger.debug({ err: error }, '关闭只读分享连接失败');
    }
  }

  if (trustProxy) app.set('trust proxy', trustProxy === 'true' ? 1 : trustProxy);

  // Helmet security headers
  const helmet = require('helmet');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // Safari upgrades loopback HTTP assets and breaks direct Compose access
        // when TLS is terminated by an optional reverse proxy.
        upgradeInsecureRequests: null,
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://fonts.loli.net"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com", "https://fonts.loli.net", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
      }
    },
    crossOriginEmbedderPolicy: false
  }));

  app.disable('x-powered-by');
  if (Array.isArray(corsOrigins) && corsOrigins.length > 0) {
    app.use(cors({
      origin(origin, callback) {
        callback(null, !origin || corsOrigins.includes(origin));
      },
      allowedHeaders: ['Content-Type', 'x-admin-password', 'x-edit-password', 'x-data-epoch'],
      exposedHeaders: ['X-Data-Epoch'],
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
    }));
  }
  app.use(express.json({ limit: '20mb', inflate: false }));
  app.use(createWorkspaceAccess({
    store, password: options.workspacePassword ?? process.env.WORKSPACE_PASSWORD ?? '',
    username: options.workspaceUsername ?? process.env.WORKSPACE_USERNAME ?? 'admin'
  }));
  app.use(securityHeaders);
  app.use(pinoHttp({
    logger,
    serializers: { req: logger.sanitizeRequest },
    autoLogging: { ignore: (req) => req.url === '/events' || req.url.startsWith('/api/share/events') }
  }));
  app.use(csrfProtection);

  // HTTPS redirect hint for production
  if (process.env.NODE_ENV === 'production') {
    app.use((req, res, next) => {
      if (req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
        return res.status(403).json({ message: 'HTTPS required in production' });
      }
      next();
    });
  }

  function sendUpdateToClients(data) {
    if (data.type === 'restoreComplete') data = { ...data, dataEpoch: store.getDataEpoch() };
    if (data.type === 'settingsUpdate') data = { ...data, settings: { ...sanitizeSettingsForClient(data.settings), settingsRevision: store.getSettingsRevision() } };
    connectedClients.forEach((client) => {
      client.write(`data: ${JSON.stringify(data)}\n\n`);
    });

    // 分享端只接收“数据已变化”的通知，不广播完整项目或设置内容。
    shareClients = shareClients.filter((client) => {
      let access;
      try {
        access = resolveShareAccess(store, client.path, client.token);
      } catch (error) {
        logger.warn({ err: error }, '无法验证只读分享连接');
        closeShareClient(client);
        return false;
      }
      if (!access.ok) {
        closeShareClient(client);
        return false;
      }
      try {
        client.response.write(`data: ${JSON.stringify({ type: 'invalidate', at: new Date().toISOString() })}\n\n`);
        return true;
      } catch (error) {
        logger.debug({ err: error }, '发送只读分享更新通知失败');
        closeShareClient(client);
        return false;
      }
    });
  }

  // 认证中间件（从 middleware/auth.js 加载）
  const requireAdminPassword = createRequireAdminPassword(backupPassword);
  const requireEditAccess = createRequireEditAccess(store);
  const apiReadOnlyGuard = createApiReadOnlyGuard(store, { adminPassword: backupPassword });

  function baseUrlFromRequest(req) {
    return `${req.protocol}://${req.get('host')}`;
  }

  // SSE endpoint — read-only real-time sync, no auth required (write endpoints are protected)
  app.get('/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });

    res.write(': connected\n\n');
    connectedClients.push(res);

    // 心跳检测，每 25 秒发送一次
    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    // 连接超时保护：1小时后自动断开，防止僵尸连接累积
    const connectionTimeout = setTimeout(() => {
      clearInterval(heartbeat);
      res.end();
      connectedClients = connectedClients.filter((client) => client !== res);
    }, 3600000); // 1小时 = 3600000毫秒

    req.on('close', () => {
      clearTimeout(connectionTimeout);
      clearInterval(heartbeat);
      connectedClients = connectedClients.filter((client) => client !== res);
    });
  });

  function openShareEventStream(req, res, identity) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(': connected\n\n');

    const client = { response: res, path: identity.path, token: identity.token };
    shareClients.push(client);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    const connectionTimeout = setTimeout(() => {
      clearInterval(heartbeat);
      res.end();
      shareClients = shareClients.filter((item) => item !== client);
    }, 3600000);

    req.on('close', () => {
      clearTimeout(connectionTimeout);
      clearInterval(heartbeat);
      shareClients = shareClients.filter((item) => item !== client);
    });
  }

  // Apply rate limiters to sensitive routes before mounting routers
  app.use('/api/verify-password', passwordLimiter);
  app.use('/api/backup', backupLimiter);
  app.use('/api/restore', backupLimiter);
  // 分享接口必须在全局写入保护前声明：它只提供 GET，其他方法始终明确返回 405。
  app.use('/api/share', createShareRouter({ openShareEventStream, store }));
  app.use('/api/ai', createAiRouter({ store }));
  app.use('/api', (req, res, next) => {
    const epoch = store.getDataEpoch();
    res.setHeader('X-Data-Epoch', epoch);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (store.isRestoring()) return res.status(423).json({ code: 'RESTORE_IN_PROGRESS', message: '数据恢复正在进行，本次未写入，请保留草稿并稍后重试' });
      if (req.path.startsWith('/schedules') && req.get('x-data-epoch') && req.get('x-data-epoch') !== epoch) {
        return res.status(409).json({ code: 'DATA_RESTORED', message: '数据已恢复，旧操作已失效；草稿仍保留，请重新打开项目后再保存' });
      }
    }
    next();
  });
  app.use('/api', apiReadOnlyGuard);

  app.use('/api/schedules', createSchedulesRouter({ apiReadOnlyGuard, requireEditAccess, sendUpdateToClients, store }));
  app.use('/api', createBackupRouter({
    backupPassword,
    backupService,
    backupUploads,
    apiReadOnlyGuard,
    requireAdminPassword,
    requireEditAccess,
    sendUpdateToClients,
    store
  }));
  app.use('/api/settings', createSettingsRouter({
    baseUrlFromRequest,
    apiReadOnlyGuard,
    requireAdminPassword,
    requireEditAccess,
    sendUpdateToClients,
    store
  }));
  app.use('/api/history', createHistoryRouter({ apiReadOnlyGuard, requireAdminPassword, store }));
  app.use('/api/webhook', createWebhookRouter({ apiReadOnlyGuard, requireAdminPassword, store }));
  app.use('/api/calendar', createCalendarRouter({ store }));
  app.use('/api/export', createExportRouter({ store }));
  app.use('/api/schedules/batch', createBatchRouter({ apiReadOnlyGuard, requireEditAccess, sendUpdateToClients, store }));
  app.use('/api/schedules/search', createSearchRouter({ store }));
  app.use('/api/schedules/conflicts', createConflictRouter({ store }));
  app.use('/api/statistics', createStatisticsRouter({ store }));
  app.use('/api', createSystemRouter({ backupService, requireAdminPassword, store }));

  function sendAiGuide(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(path.join(CLIENT_DIR, 'ai-guide.html'));
  }
  app.get('/ai-guide.html', sendAiGuide);
  app.use('/shared', express.static(path.resolve(CLIENT_DIR, '..', 'shared')));
  app.use(express.static(CLIENT_DIR));
  app.get('/', (req, res) => res.sendFile(path.join(CLIENT_DIR, 'index.html')));

  // 可配置的只读分享子页面路由。始终返回独立页面，不依赖 ?readonly=1。
  app.get('/:sharePath', (req, res, next) => {
    try {
      const access = resolveShareAccess(store, req.params.sharePath, req.query.token);
      if (access.status === 404) return next();
      if (!access.ok) res.status(access.status);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.sendFile(path.join(CLIENT_DIR, 'readonly.html'));
    } catch (e) {
      return next();
    }
  });

  // An existing share named "ai" keeps its address and token check.
  app.get(['/ai', '/ai/guide'], sendAiGuide);

  app.use((error, req, res, next) => {
    logger.error(error);
    try {
      addHistoryRecord(store, req, 'error', '服务器错误', error.message || '服务器错误', error.stack || '');
    } catch (_) {}
    const statusCode = error && error.message
      && /无效|不支持|校验|损坏|缺少|不一致/.test(error.message) ? 400 : 500;
    res.status(error.status || statusCode).json({ message: error.message || '服务器错误' });
  });

  // Auto-backup: daily at 03:00
  const autoCronJob = cron.schedule('0 3 * * *', async () => {
    try {
      await backupService.createBackup();
      logger.info('自动备份完成');
    } catch (err) {
      logger.error(err, '自动备份失败');
      sendUpdateToClients({ type: 'backupStatus', warning: '自动备份失败，请管理员检查备份诊断' });
    }
  });

  function closeEventStreams() {
    connectedClients.forEach((c) => {
      try { c.end(); } catch (_) {}
    });
    connectedClients = [];
    shareClients.forEach((client) => {
      closeShareClient(client);
    });
    shareClients = [];
  }

  function stop() {
    if (typeof autoCronJob.destroy === 'function') autoCronJob.destroy();
    else autoCronJob.stop();
    closeEventStreams();
    backupUploads.close();
    if (store.db) {
      try { store.db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
      try { store.db.close(); } catch (_) {}
    }
  }

  return { app, backupService, store, closeEventStreams, stop };
}

module.exports = { createApp };
