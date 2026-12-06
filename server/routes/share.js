const express = require('express');

const { APP_VERSION, BUILD_DATE } = require('../config');
const { timingSafeEqual } = require('../utils/normalize');

function resolveShareAccess(store, requestedPath, suppliedToken) {
  const settings = store.readSettings();
  const access = settings.access || {};
  const path = String(requestedPath || '').replace(/^\/+|\/+$/g, '');

  if (!access.shareEnabled || !path || path !== access.sharePath) {
    return { ok: false, status: 404, message: '只读分享未启用或地址已失效' };
  }
  if (access.shareToken && !timingSafeEqual(String(suppliedToken || ''), access.shareToken)) {
    return { ok: false, status: 403, message: '分享链接无效或缺少访问令牌' };
  }

  return {
    ok: true,
    settings,
    identity: {
      path: access.sharePath,
      token: String(suppliedToken || '')
    }
  };
}

function sanitizeShareSettings(settings) {
  return {
    typeColors: settings.typeColors || {},
    roleCategories: settings.roleCategories || [],
    commonLocations: settings.commonLocations || [],
    commonDirectors: settings.commonDirectors || [],
    commonPhotographers: settings.commonPhotographers || [],
    commonProductionFacilities: settings.commonProductionFacilities || [],
    commonRdFacilities: settings.commonRdFacilities || [],
    commonOperationalFacilities: settings.commonOperationalFacilities || [],
    commonAudioFacilities: settings.commonAudioFacilities || [],
    commonBusinessFacilities: settings.commonBusinessFacilities || [],
    customRoleOptions: settings.customRoleOptions || {}
  };
}

function createShareRouter({ openShareEventStream, store }) {
  const router = express.Router();

  function requireShareAccess(req, res, next) {
    try {
      const access = resolveShareAccess(store, req.query.path, req.query.token);
      if (!access.ok) {
        return res.status(access.status).json({ message: access.message, code: 'SHARE_ACCESS_DENIED' });
      }
      req.shareAccess = access;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      next();
    } catch (error) {
      next(error);
    }
  }

  router.get('/bootstrap', requireShareAccess, (req, res) => {
    const etag = `W/"${APP_VERSION}-${store.getDataEpoch()}-${store.getContentRevision()}"`;
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) return res.status(304).end();
    const schedules = store.readSchedules();
    const scheduleMap = {};
    schedules.forEach((item) => {
      scheduleMap[item.date] = item.projects || [];
    });

    res.json({
      version: APP_VERSION,
      buildDate: BUILD_DATE,
      generatedAt: new Date().toISOString(),
      sharePath: req.shareAccess.identity.path,
      settings: sanitizeShareSettings(req.shareAccess.settings),
      schedules: scheduleMap
    });
  });

  router.get('/events', requireShareAccess, (req, res) => {
    openShareEventStream(req, res, req.shareAccess.identity);
  });

  router.all('*', (req, res) => {
    res.status(405).json({ message: '只读分享接口不接受写入操作', code: 'SHARE_READ_ONLY' });
  });

  return router;
}

module.exports = {
  createShareRouter,
  resolveShareAccess,
  sanitizeShareSettings
};
