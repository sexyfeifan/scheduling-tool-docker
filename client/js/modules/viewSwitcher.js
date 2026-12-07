/**
 * 视图切换器模块
 * 管理周视图（主视图）与辅助视图（单日/月/人员）之间的切换
 */

const VIEW_CONFIG = {
  week: { panelSelector: '.schedule-container', btnId: 'view-week' },
  month: { panelId: 'month-view', btnId: 'view-month' },
  personnel: { panelId: 'personnel-view', btnId: 'view-personnel' },
  day: { panelId: 'day-view', btnId: 'view-day' }
};

let currentView = 'week';
const renderCallbacks = {};
const weekHeaderEl = document.querySelector('.week-header');
const BODY_VIEW_CLASSES = Object.keys(VIEW_CONFIG).map(name => `view-${name}`);

function getPanel(name, config) {
  if (config.panelId) return document.getElementById(config.panelId);
  if (config.panelSelector) return document.querySelector(config.panelSelector);
  return null;
}

/**
 * 初始化视图切换器
 * @param {Object} callbacks - { month: fn, personnel: fn, day: fn }
 */
function initViewSwitcher(callbacks = {}) {
  Object.assign(renderCallbacks, callbacks);

  Object.entries(VIEW_CONFIG).forEach(([viewName, config]) => {
    const btn = document.getElementById(config.btnId);
    if (btn) {
      btn.addEventListener('click', () => {
        switchView(viewName);
      });
    }
  });
}

/**
 * 切换到指定视图
 * @param {string} viewName - 'week' | 'month' | 'personnel' | 'day'
 */
function switchView(viewName) {
  if (!VIEW_CONFIG[viewName] || viewName === currentView) return;

  currentView = viewName;

  // 桌面端和移动端共用同一份视图状态。此前这里只由移动端回调更新，
  // 导致桌面端保留 body.view-week，并被 CSS !important 强制显示周视图。
  document.body.classList.remove(...BODY_VIEW_CLASSES, 'mobile-day-mode');
  document.body.classList.add(`view-${viewName}`);
  if (viewName === 'day' && document.body.classList.contains('mobile-device')) {
    document.body.classList.add('mobile-day-mode');
  }

  Object.entries(VIEW_CONFIG).forEach(([name, config]) => {
    const panel = getPanel(name, config);
    const btn = document.getElementById(config.btnId);
    if (panel) {
      panel.style.display = name === viewName ? '' : 'none';
      panel.classList.toggle('active', name === viewName);
    }
    if (btn) {
      btn.classList.toggle('active', name === viewName);
    }
  });

  if (weekHeaderEl) {
    weekHeaderEl.style.display = viewName === 'week' ? '' : 'none';
  }

  renderCurrentView();
}

function renderCurrentView() {
  return renderCallbacks[currentView]?.();
}

function getCurrentView() {
  return currentView;
}

export { initViewSwitcher, switchView, getCurrentView, renderCurrentView };
