const ICON_BASE = '/assets/card-icons';

const PLATFORM_ICONS = new Map([
  ['微博', `${ICON_BASE}/weibo.png`],
  ['weibo', `${ICON_BASE}/weibo.png`],
  ['抖音', `${ICON_BASE}/douyin.png`],
  ['douyin', `${ICON_BASE}/douyin.png`],
  ['tiktok', `${ICON_BASE}/douyin.png`],
  ['b站', `${ICON_BASE}/bilibili.png`],
  ['哔哩哔哩', `${ICON_BASE}/bilibili.png`],
  ['bilibili', `${ICON_BASE}/bilibili.png`],
  ['视频号', `${ICON_BASE}/shipinhao.png`],
  ['微信视频号', `${ICON_BASE}/shipinhao.png`],
  ['小红书', `${ICON_BASE}/xiaohongshu.png`],
  ['rednote', `${ICON_BASE}/xiaohongshu.png`]
]);

const ORIENTATION_ICON = `${ICON_BASE}/orientation-phone.png`;

function normalizeLabel(value) {
  return String(value == null ? '' : value).trim();
}

function normalizeKey(value) {
  return normalizeLabel(value).toLowerCase().replace(/\s+/g, '');
}

function escapeHtml(value) {
  return normalizeLabel(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

export function resolvePlatformIcon(platform) {
  return PLATFORM_ICONS.get(normalizeKey(platform)) || null;
}

export function resolveOrientation(orientation) {
  const key = normalizeKey(orientation);
  if (['横屏', '横向', 'landscape'].includes(key)) return { label: '横屏', landscape: true };
  if (['竖屏', '竖向', 'portrait'].includes(key)) return { label: '竖屏', landscape: false };
  return null;
}

export function renderProjectCardIcons(project = {}) {
  const badges = [];

  for (const platform of Array.isArray(project.platforms) ? project.platforms : []) {
    const label = normalizeLabel(platform);
    if (!label) continue;
    const icon = resolvePlatformIcon(label);
    if (icon) {
      const safeLabel = escapeHtml(label);
      badges.push(`<span class="card-icon-badge card-platform-icon" role="img" aria-label="投放平台：${safeLabel}" title="投放平台：${safeLabel}"><img data-card-icon="platform" src="${icon}" alt="" decoding="async" loading="eager"></span>`);
    } else {
      badges.push(`<span class="badge-tag badge-platform card-platform-fallback" title="投放平台：${escapeHtml(label)}">${escapeHtml(label)}</span>`);
    }
  }

  for (const orientation of Array.isArray(project.orientations) ? project.orientations : []) {
    const label = normalizeLabel(orientation);
    if (!label) continue;
    const resolved = resolveOrientation(label);
    if (resolved) {
      const orientationClass = resolved.landscape ? ' is-landscape' : '';
      badges.push(`<span class="card-icon-badge card-orientation-icon${orientationClass}" role="img" aria-label="拍摄方向：${resolved.label}" title="拍摄方向：${resolved.label}"><img data-card-icon="orientation" src="${ORIENTATION_ICON}" alt="" decoding="async" loading="eager"></span>`);
    } else {
      badges.push(`<span class="badge-tag badge-orientation card-orientation-fallback" title="拍摄方向：${escapeHtml(label)}">${escapeHtml(label)}</span>`);
    }
  }

  return badges.length > 0 ? `<span class="card-media-badges">${badges.join('')}</span>` : '';
}

export async function waitForCardIcons(root, timeoutMs = 2500) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const images = Array.from(root.querySelectorAll('img[data-card-icon]'));
  await Promise.all(images.map((image) => {
    if (image.complete) return Promise.resolve();
    return new Promise((resolve) => {
      let timeoutId;
      const finish = () => {
        clearTimeout(timeoutId);
        image.removeEventListener('load', finish);
        image.removeEventListener('error', finish);
        resolve();
      };
      image.addEventListener('load', finish, { once: true });
      image.addEventListener('error', finish, { once: true });
      timeoutId = setTimeout(finish, timeoutMs);
    });
  }));
}
