const { timingSafeEqual } = require('../utils/normalize');

// 可选的外网工作区保护；分享页仍只通过独立分享通道获取数据。
function createWorkspaceAccess({ password = '', username = 'admin', store }) {
  return (req, res, next) => {
    if (!password) return next();
    const publicAssets = /^(?:\/css\/|\/assets\/|\/js\/modules\/|\/js\/vendor\/|\/shared\/)/;
    const access = store.readSettings().access;
    const sharePath = access?.sharePath || 'canbox';
    // A disabled "ai" share falls back to the workspace guide and its authentication.
    const requestedShare = /^\/([\w-]+)\/?$/.exec(req.path)?.[1];
    const isSharePage = requestedShare === sharePath && (requestedShare.toLowerCase() !== 'ai' || access?.shareEnabled);
    if (['/api/health', '/api/ready', '/readonly.html', '/js/readonly.js', '/favicon.ico'].includes(req.path)
      || isSharePage
      || req.path.startsWith('/api/share/') || publicAssets.test(req.path)) return next();
    let credentials = '';
    const header = req.get('authorization') || '';
    if (header.startsWith('Basic ')) credentials = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colon = credentials.indexOf(':');
    if (colon >= 0 && timingSafeEqual(credentials.slice(0, colon), username)
      && timingSafeEqual(credentials.slice(colon + 1), password)) return next();
    res.set('WWW-Authenticate', 'Basic realm="Scheduling workspace", charset="UTF-8"');
    res.set('Cache-Control', 'no-store');
    return res.status(401).json({ code: 'WORKSPACE_AUTH_REQUIRED', message: '请先登录工作区；公开只读页面请使用分享地址' });
  };
}
module.exports = { createWorkspaceAccess };
