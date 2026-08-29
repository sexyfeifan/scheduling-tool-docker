/**
 * API 只读模式中间件
 * 当 settings.apiReadOnly === true 时，拒绝所有非 GET/HEAD/OPTIONS 请求
 */

const { timingSafeEqual } = require('../utils/normalize');

function createApiReadOnlyGuard(store, options = {}) {
  const adminPassword = String(options.adminPassword || '');

  return function apiReadOnlyGuard(req, res, next) {
    // 允许安全方法
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }

    // 管理员必须始终能够关闭只读模式。
    if (req.path === '/verify-password' || req.path === '/settings/api-access') return next();

    const suppliedAdminPassword = String(req.headers['x-admin-password'] || '');
    if (adminPassword && timingSafeEqual(suppliedAdminPassword, adminPassword)) {
      return next();
    }

    try {
      const settings = store.readSettings();
      if (settings && settings.apiReadOnly) {
        return res.status(403).json({
          error: 'API 只读模式已启用，不允许写入操作',
          code: 'API_READ_ONLY',
          hint: '请在管理后台 → API 管理 中关闭只读模式'
        });
      }
    } catch (e) {
      return res.status(503).json({
        error: '无法确认 API 写入状态',
        code: 'API_READ_ONLY_STATE_UNAVAILABLE'
      });
    }

    next();
  };
}

module.exports = { createApiReadOnlyGuard };
