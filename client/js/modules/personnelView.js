/**
 * 人员排期视图模块
 * 以人员为行、日期为列的矩阵，显示每个人的排期
 * 显示设置中所有人员（含无排期的），按 roleCategories 顺序排列
 */

import { escapeHtml, escapeAttr, formatDate, shiftCalendarMonth, ensureTextContrast } from './utils.js';
import { getStoredRoleValue, parseStoredOptionValues } from './formValues.js';

const ROLE_COLORS = {
  director: '#3B82F6',
  photographer: '#10B981',
  production: '#F59E0B',
  rd: '#8B5CF6',
  operational: '#EC4899',
  audio: '#06B6D4',
  business: '#F97316',
  location: '#794f27'
};

const NAME_WIDTH_KEY = 'scheduling-personnel-name-width';
const NAME_WIDTH_DEFAULT = 140;
const NAME_WIDTH_MIN = 96;
const NAME_WIDTH_MAX = 420;
const NAME_WIDTH_STEP = 16;

export function createPersonnelViewModule({ api, onJumpToWeek }) {
  let currentDate = new Date();
  let cachedData = {};
  let renderRevision = 0;

  function clampNameWidth(value) {
    return Math.max(NAME_WIDTH_MIN, Math.min(NAME_WIDTH_MAX, Math.round(Number(value) || NAME_WIDTH_DEFAULT)));
  }

  function readNameWidth() {
    try {
      const stored = Number(window.localStorage?.getItem(NAME_WIDTH_KEY));
      if (Number.isFinite(stored) && stored > 0) return clampNameWidth(stored);
    } catch { /* Private browsing can disable storage. */ }
    return NAME_WIDTH_DEFAULT;
  }

  let nameColumnWidth = readNameWidth();

  function applyNameColumnWidth(container = document.getElementById('personnel-view-table')) {
    // 单元测试用轻量 DOM stub：缺少浏览器样式 API 时跳过即可。
    if (!container || !container.style?.setProperty) return;
    container.style.setProperty('--personnel-name-width', `${nameColumnWidth}px`);
    const handle = container.querySelector?.('.personnel-col-resize');
    if (handle) handle.setAttribute('aria-valuenow', String(nameColumnWidth));
  }

  function setNameColumnWidth(value) {
    nameColumnWidth = clampNameWidth(value);
    applyNameColumnWidth();
    try { window.localStorage?.setItem(NAME_WIDTH_KEY, String(nameColumnWidth)); } catch { /* Keep in-memory width. */ }
  }

  function init() {
    const prevBtn = document.getElementById('personnel-prev');
    const nextBtn = document.getElementById('personnel-next');
    if (prevBtn) prevBtn.addEventListener('click', () => { currentDate = shiftCalendarMonth(currentDate, -1); render(); });
    if (nextBtn) nextBtn.addEventListener('click', () => { currentDate = shiftCalendarMonth(currentDate, 1); render(); });
    const toggleScheduled = document.getElementById('personnel-scheduled-only');
    if (toggleScheduled) toggleScheduled.addEventListener('change', () => render());

    const container = document.getElementById('personnel-view-table');
    if (!container) return;
    applyNameColumnWidth(container);

    // elastic-panel-resize 思路：拖动姓名列右缘，方向键/Home/End 可键盘调节，
    // 双击或 Esc 重置为默认宽度。
    container.addEventListener('pointerdown', event => {
      const handle = event.target.closest?.('.personnel-col-resize');
      if (!handle) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = nameColumnWidth;
      const move = moveEvent => setNameColumnWidth(startWidth + (moveEvent.clientX - startX));
      const finish = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        handle.classList.remove('resizing');
        document.body.classList.remove('is-resizing-personnel-col');
      };
      handle.classList.add('resizing');
      document.body.classList.add('is-resizing-personnel-col');
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    });

    container.addEventListener('keydown', event => {
      const handle = event.target.closest?.('.personnel-col-resize');
      if (!handle) return;
      if (event.key === 'ArrowLeft') setNameColumnWidth(nameColumnWidth - NAME_WIDTH_STEP);
      else if (event.key === 'ArrowRight') setNameColumnWidth(nameColumnWidth + NAME_WIDTH_STEP);
      else if (event.key === 'Home') setNameColumnWidth(NAME_WIDTH_MIN);
      else if (event.key === 'End') setNameColumnWidth(NAME_WIDTH_MAX);
      else if (event.key === 'Escape') setNameColumnWidth(NAME_WIDTH_DEFAULT);
      else return;
      event.preventDefault();
    });

    container.addEventListener('dblclick', event => {
      if (event.target.closest?.('.personnel-col-resize')) setNameColumnWidth(NAME_WIDTH_DEFAULT);
    });
  }

  async function render() {
    const revision = ++renderRevision;
    const container = document.getElementById('personnel-view-table');
    if (!container) return;

    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const lastDay = new Date(year, month + 1, 0).getDate();
    const dates = [];
    for (let d = 1; d <= lastDay; d++) {
      dates.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }

    const endDate = dates[dates.length - 1];

    const title = document.getElementById('personnel-view-title');
    if (title) {
      title.textContent = `${year}年${month + 1}月 人员排期`;
    }

    let settings = null;
    try {
      settings = await api.getSettings();
    } catch (e) {
      console.error('[personnel] 获取设置失败:', e);
    }
    if (revision !== renderRevision) return;

    try {
      const response = await api.fetchSchedules(dates[0], endDate);
      if (revision !== renderRevision) return;
      cachedData = {};
      if (response && typeof response === 'object') {
        if (Array.isArray(response)) {
          response.forEach(item => { cachedData[item.date] = item.projects || []; });
        } else {
          Object.keys(response).forEach(date => {
            cachedData[date] = Array.isArray(response[date]) ? response[date] : [];
          });
        }
      }
    } catch (e) {
      if (revision !== renderRevision) return;
      console.error('[personnel] 获取数据失败:', e);
      container.innerHTML = '<p class="view-error">排期加载失败，请重新切换视图后重试</p>';
      return;
    }

    const roleCategories = (settings && settings.roleCategories) || [];
    const customRoleOptions = (settings && settings.customRoleOptions) || {};

    const persons = [];
    const seen = new Set();
    const roleValue = getStoredRoleValue;

    roleCategories.forEach(cat => {
      if (cat.key === 'location') return;
      const optionsKey = cat.optionsKey || `common${cat.key.charAt(0).toUpperCase() + cat.key.slice(1)}s`;
      let names = customRoleOptions[cat.key] || settings?.[optionsKey] || [];
      if (!Array.isArray(names)) names = [];

      const allNames = new Set(parseStoredOptionValues(names, names));
      dates.forEach(date => {
        (cachedData[date] || []).forEach(project => {
          parseStoredOptionValues(roleValue(project, cat.key), names).forEach(name => allNames.add(name));
        });
      });
      allNames.forEach(name => {
        const k = `${name}|${cat.key}`;
        if (!seen.has(k)) {
          seen.add(k);
          persons.push({ name, roleKey: cat.key, roleLabel: cat.label, color: ROLE_COLORS[cat.key] || '#999', options: names });
        }
      });
    });

    // 添加老刀出镜虚拟角色（姜轩 · 出镜），插入到姜轩导演正下方
    const laodaoEntry = { name: '姜轩', roleKey: 'laodao', roleLabel: '出镜', color: '#F59E0B', isLaodao: true };
    const jiangIdx = persons.findIndex(p => p.name === '姜轩');
    if (jiangIdx >= 0) {
        persons.splice(jiangIdx + 1, 0, laodaoEntry);
    } else {
        persons.push(laodaoEntry);
    }
    seen.add('姜轩|laodao');

    const scheduledOnly = document.getElementById('personnel-scheduled-only');
    const filterScheduled = scheduledOnly && scheduledOnly.checked;

    if (filterScheduled) {
      const filtered = persons.filter(person => {
        return dates.some(date => {
          return (cachedData[date] || []).some(proj => {
            if (person.isLaodao) return proj.laodao === true;
            return parseStoredOptionValues(roleValue(proj, person.roleKey), person.options).includes(person.name);
          });
        });
      });
      persons.length = 0;
      filtered.forEach(p => persons.push(p));
    }

    if (persons.length === 0) {
      container.innerHTML = filterScheduled
        ? '<p style="color:#999;padding:24px;text-align:center">当前时间范围内没有排期人员</p>'
        : '<p style="color:#999;padding:24px;text-align:center">请在设置中配置人员列表</p>';
      return;
    }

    let html = '<div class="personnel-matrix">';

    // 计算最长项目名，确定统一列宽
    let maxNameLen = 4; // 最少4个字符宽
    dates.forEach(date => {
      (cachedData[date] || []).forEach(proj => {
        if (proj.name && proj.name.length > maxNameLen) maxNameLen = proj.name.length;
      });
    });
    const dayColWidth = Math.max(80, maxNameLen * 14 + 16) + 'px';
    const gridCols = `var(--personnel-name-width, ${NAME_WIDTH_DEFAULT}px) repeat(${dates.length}, ${dayColWidth})`;

    html += `<div class="personnel-header" style="grid-template-columns:${gridCols}">`;
    html += `<div class="personnel-header-cell personnel-name-col">人员<span class="personnel-col-resize" role="separator" aria-orientation="vertical" aria-label="调整人员列宽" aria-valuemin="${NAME_WIDTH_MIN}" aria-valuemax="${NAME_WIDTH_MAX}" aria-valuenow="${nameColumnWidth}" tabindex="0" title="拖动调整列宽，双击重置"></span></div>`;
    dates.forEach(date => {
      const d = new Date(date);
      const isWeekend = d.getDay() === 0 || d.getDay() === 6;
      const isToday = date === formatDate(new Date());
      const dayLabel = `${d.getMonth() + 1}/${d.getDate()} ${'日一二三四五六'[d.getDay()]}`;
      html += `<div class="personnel-header-cell ${isWeekend ? 'weekend' : ''} ${isToday ? 'today' : ''}" title="${date}">${dayLabel}</div>`;
    });
    html += '</div>';

    persons.forEach(person => {
      let scheduleCount = 0;
      dates.forEach(date => {
        (cachedData[date] || []).forEach(proj => {
          if (person.isLaodao ? proj.laodao === true : parseStoredOptionValues(roleValue(proj, person.roleKey), person.options).includes(person.name)) scheduleCount++;
        });
      });

      html += `<div class="personnel-row" style="grid-template-columns:${gridCols}">`;
      html += `<div class="personnel-name-cell"><span class="person-role-dot" style="background:${person.color}"></span>${escapeHtml(person.name)}<span class="person-role-label">${escapeHtml(person.roleLabel)}</span>`;
      if (scheduleCount > 0) {
        html += `<span class="person-schedule-count">${scheduleCount}</span>`;
      }
      html += '</div>';

      dates.forEach(date => {
        const projects = (cachedData[date] || []).filter(p => person.isLaodao ? p.laodao === true : parseStoredOptionValues(roleValue(p, person.roleKey), person.options).includes(person.name));
        const isToday = date === formatDate(new Date());
        const d = new Date(date);
        const isWeekend = d.getDay() === 0 || d.getDay() === 6;

        html += `<div class="personnel-cell ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}" data-date="${date}">`;
        projects.forEach(proj => {
          const tc = TYPE_COLORS_PROXY[proj.type];
          html += `<div class="personnel-project-tag" style="background:${tc.bg};color:${tc.color}" title="${escapeAttr(proj.name)} · ${proj.startTime || ''} · ${proj.type || ''}">`;
          html += escapeHtml(proj.name);
          html += '</div>';
        });
        html += '</div>';
      });

      html += '</div>';
    });

    html += '</div>';

    const totalSlots = dates.reduce((sum, d) => sum + (cachedData[d] || []).length, 0);
    html += '<div class="personnel-summary">';
    html += `<span>共 ${persons.length} 人</span>`;
    html += `<span>${dates.length} 天</span>`;
    html += `<span>${totalSlots} 个排期</span>`;
    html += '</div>';

    container.innerHTML = html;
    applyNameColumnWidth(container);

    container.querySelectorAll('.personnel-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        if (onJumpToWeek) onJumpToWeek(cell.dataset.date);
      });
    });
  }

  return { init, render };
}

const STATUS_COLORS = {
  '待确认': '#94A3B8',
  '已确认': '#3B82F6',
  '已完成': '#10B981',
  '取消': '#EF4444'
};

const TYPE_COLORS_PROXY = new Proxy({}, {
  get(_, typeName) {
    const hex = (window.typeColors && Object.hasOwn(window.typeColors, typeName) && window.typeColors[typeName]) || (window.getTypeColor && window.getTypeColor(typeName)) || '#9f927d';
    return { bg: ensureTextContrast(hex), color: '#fff' };
  }
});
