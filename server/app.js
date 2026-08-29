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
const { timingSafeEqual } = require('./utils/normalize');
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
const { createBackupService } = require('./services/backupService');
const { createSqliteStore } = require('./services/sqliteStore');
const { addHistoryRecord } = require('./utils/historyHelper');

function createApp(options = {}) {
  const app = express();
  const store = options.store || createSqliteStore(options);
  const backupService = createBackupService(store);
  const backupPassword = options.backupPassword || BACKUP_PASSWORD;
  const corsOrigins = options.corsOrigins !== undefined ? options.corsOrigins : CORS_ORIGINS;
  const trustProxy = options.trustProxy !== undefined ? options.trustProxy : TRUST_PROXY;
  const passwordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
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

  if (trustProxy) app.set('trust proxy', trustProxy === 'true' ? 1 : trustProxy);

  // Helmet security headers
  const helmet = require('helmet');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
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
      allowedHeaders: ['Content-Type', 'x-admin-password', 'x-edit-password'],
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
    }));
  }
  app.use(express.json({ limit: '20mb' }));
  app.use(securityHeaders);
  app.use(pinoHttp({
    logger,
    serializers: { req: logger.sanitizeRequest },
    autoLogging: { ignore: (req) => req.url === '/events' }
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
    connectedClients.forEach((client) => {
      client.write(`data: ${JSON.stringify(data)}\n\n`);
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

  // Apply rate limiters to sensitive routes before mounting routers
  app.use('/api/verify-password', passwordLimiter);
  app.use('/api/backup', backupLimiter);
  app.use('/api/restore', backupLimiter);
  app.use('/api', apiReadOnlyGuard);

  app.use('/api/schedules', createSchedulesRouter({ apiReadOnlyGuard, requireEditAccess, sendUpdateToClients, store }));
  app.use('/api', createBackupRouter({
    backupPassword,
    backupService,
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

  app.use(express.static(CLIENT_DIR));
  app.get('/', (req, res) => res.sendFile(path.join(CLIENT_DIR, 'index.html')));

  // 可配置的只读分享子页面路由。API 和静态资源已经在此前完成匹配。
  app.get('/:sharePath', (req, res, next) => {
    try {
      const settings = store.readSettings();
      const access = settings.access || {};
      if (!access.shareEnabled || req.params.sharePath !== access.sharePath) {
        return next();
      }
      if (access.shareToken && !timingSafeEqual(String(req.query.token || ''), access.shareToken)) {
        return res.status(403).send('分享链接无效');
      }
      return res.sendFile(path.join(CLIENT_DIR, 'index.html'));
    } catch (e) {
      return next();
    }
  });

  app.use((error, req, res, next) => {
    logger.error(error);
    try {
      addHistoryRecord(store, req, 'error', '服务器错误', error.message || '服务器错误', error.stack || '');
    } catch (_) {}
    const statusCode = error && error.message
      && /无效|不支持|校验|损坏|缺少|不一致/.test(error.message) ? 400 : 500;
    res.status(statusCode).json({ message: error.message || '服务器错误' });
  });

  // Auto-backup: daily at 03:00
  const autoCronJob = cron.schedule('0 3 * * *', async () => {
    try {
      await backupService.createBackup();
      logger.info('自动备份完成');
    } catch (err) {
      logger.error(err, '自动备份失败');
    }
  });

  function stop() {
    if (typeof autoCronJob.destroy === 'function') autoCronJob.destroy();
    else autoCronJob.stop();
    connectedClients.forEach((c) => {
      try { c.end(); } catch (_) {}
    });
    connectedClients = [];
    if (store.db) {
      try { store.db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
      try { store.db.close(); } catch (_) {}
    }
  }

  return { app, backupService, store, stop };
}

module.exports = { createApp };
