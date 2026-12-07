/**
 * 认证中间件
 * 从 app.js 抽取，集中管理密码验证逻辑
 */

const { verifyPassword, timingSafeEqual } = require('../utils/normalize');

/**
 * 创建管理员密码验证中间件
 * @param {string} backupPassword - 管理员密码
 */
function createRequireAdminPassword(backupPassword) {
  return function requireAdminPassword(req, res, next) {
    const headerPassword = req.headers['x-admin-password'];
    if (!timingSafeEqual(String(headerPassword || ''), String(backupPassword))) {
      return res.status(401).json({ message: '管理员密码无效' });
    }
    next();
  };
}

/**
 * 创建编辑权限验证中间件
 * @param {object} store - 数据存储实例
 */
function createRequireEditAccess(store) {
  function resolveEditPasswordHash() {
    const settings = store.readSettings();
    return settings.access && settings.access.editPasswordHash
      ? settings.access.editPasswordHash
      : '';
  }

  return function requireEditAccess(req, res, next) {
    try {
      const expectedHash = resolveEditPasswordHash();
      if (!expectedHash) {
        next();
        return;
      }

      const candidate = String(req.headers['x-edit-password'] || '');
      if (!candidate || !verifyPassword(candidate, expectedHash)) {
        res.status(401).json({ message: '编辑密码无效' });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * CSRF 防护中间件
 * 有 body 的 POST/PUT/PATCH 请求必须携带 Content-Type: application/json。
 * 管理员备份上传的分片路由另接收不会出现在普通 HTML 表单中的二进制类型。
 * 无 body 的请求（Content-Length 为 0 或未设置）自动放行
 */
function csrfProtection(req, res, next) {
  const method = req.method.toUpperCase();
  if (['POST', 'PUT', 'PATCH'].includes(method)) {
    const contentLength = parseInt(req.headers['content-length'] || '0', 10);
    const hasBody = contentLength > 0 || req.headers['transfer-encoding'];
    if (hasBody) {
      const contentType = req.headers['content-type'] || '';
      const backupChunk = method === 'PUT' && /^\/api\/backups\/uploads\/[a-f0-9-]{36}\/?$/.test(req.path)
        && contentType === 'application/octet-stream';
      if (!backupChunk && !contentType.includes('application/json')) {
        return res.status(403).json({ message: '请求缺少必要的安全头' });
      }
    }
  }
  next();
}

module.exports = {
  createRequireAdminPassword,
  createRequireEditAccess,
  csrfProtection
};
