const dotenv = require('dotenv');
dotenv.config();

const { PORT, APP_VERSION, validateRuntimeConfig } = require('./config');
const { createApp } = require('./app');
const logger = require('./logger');
const { addHistoryRecord } = require('./utils/historyHelper');

try {
  validateRuntimeConfig();
} catch (error) {
  logger.fatal(error, '运行配置不安全，服务器拒绝启动');
  process.exit(1);
}

const runtime = createApp();
const { app, store } = runtime;
let httpServer = null;
let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, '收到停止信号，开始优雅关闭');

  const forceTimer = setTimeout(() => {
    logger.error('优雅关闭超时，强制退出');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  const finish = () => {
    try { runtime.stop(); } catch (error) { logger.error(error, '关闭运行资源失败'); }
    clearTimeout(forceTimer);
    logger.info('服务器已安全停止');
    process.exit(0);
  };

  if (httpServer) {
    httpServer.close(finish);
    // SSE 是长连接：先结束实时流，才能等到 HTTP 排空，再安全关闭 SQLite。
    runtime.closeEventStreams();
  } else finish();
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

store.ensureBootstrapFiles()
  .then(async () => {
    store.protectHistoryOnReleaseStartup();
    logger.info(`DATA_DIR=${store.dataDir}`);
    logger.info(`BACKUP_DIR=${store.backupDir}`);
    httpServer = app.listen(PORT, () => {
      logger.info(`服务器运行在端口 ${httpServer.address().port}`);
      try {
        addHistoryRecord(store, null, 'system', '启动', `服务启动成功 v${APP_VERSION} · port ${PORT}`);
      } catch (_) {}
    });
  })
  .catch((error) => {
    logger.error(error, '初始化失败，服务器拒绝启动');
    process.exit(1);
  });
