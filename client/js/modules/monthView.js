/**
 * 月视图模块 — 日历式展示
 * 显示当月每天的项目条，支持点击查看、点击日期跳转
 * 配色沿用周视图卡片颜色
 */

import { escapeHtml, escapeAttr, formatDate, getMonday, shiftCalendarMonth, ensureTextContrast } from './utils.js';
import { getProjectPeople } from '../../../shared/personnel.mjs';

export function createMonthViewModule({ api, onJumpToWeek }) {
  let currentDate = new Date();
  let cachedData = {};
  let displayMode = 'project';
  let renderRevision = 0;

  const ROLE_LABELS = {
    director: '导演', photographer: '摄影', production: '制片',
    rd: '研发', operational: '运营', audio: '录音', business: '商务'
  };

  const ROLE_COLORS = {
    director: '#3B82F6', photographer: '#10B981', production: '#F59E0B',
    rd: '#8B5CF6', operational: '#EC4899', audio: '#06B6D4', business: '#F97316'
  };

  const TYPE_COLORS_PROXY = new Proxy({}, {
    get(_, typeName) {
      const hex = (window.typeColors && Object.hasOwn(window.typeColors, typeName) && window.typeColors[typeName]) || (window.getTypeColor && window.getTypeColor(typeName)) || '#9f927d';
      return { bg: ensureTextContrast(hex), color: '#fff' };
    }
  });
  const STATUS_COLORS = {
    '待确认': '#F59E0B',
    '已确认': '#10B981',
    '已完成': '#3B82F6',
    '取消': '#EF4444',
  };

  function init() {
    const prevBtn = document.getElementById('month-prev');
    const nextBtn = document.getElementById('month-next');
    if (prevBtn) prevBtn.addEventListener('click', () => { currentDate = shiftCalendarMonth(currentDate, -1); render(); });
    if (nextBtn) nextBtn.addEventListener('click', () => { currentDate = shiftCalendarMonth(currentDate, 1); render(); });
  }

  async function render() {
    const revision = ++renderRevision;
    const container = document.getElementById('month-view-grid');
    if (!container) return;

    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = formatDate(firstDay);
    const endDate = formatDate(lastDay);

    const title = document.getElementById('month-view-title');
    if (title) title.textContent = `${year}年${month + 1}月`;

    try {
      const response = await api.fetchSchedules(startDate, endDate);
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
      console.error('[monthview] 获取数据失败:', e);
      container.innerHTML = '<p class="view-error">排期加载失败，请重新切换视图后重试</p>';
      return;
    }

    const firstDayOfWeek = firstDay.getDay();
    const totalDays = lastDay.getDate();
    const today = formatDate(new Date());

    let html = '<div class="month-gantt">';

    html += '<div class="month-header">';
    ['日', '一', '二', '三', '四', '五', '六'].forEach(d => {
      html += `<div class="month-header-cell">${d}</div>`;
    });
    html += '</div>';

    html += '<div class="month-grid">';
    for (let i = 0; i < firstDayOfWeek; i++) {
      html += '<div class="month-cell empty"></div>';
    }

    for (let day = 1; day <= totalDays; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const projects = cachedData[dateStr] || [];
      const isToday = dateStr === today;
      const dayOfWeek = new Date(year, month, day).getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      html += `<div class="month-cell ${isToday ? 'today' : ''} ${isWeekend ? 'weekend' : ''}" data-date="${dateStr}">`;
      html += `<div class="month-cell-header">`;
      html += `<span class="month-day-number">${day}</span>`;
      if (projects.length > 0) {
        html += `<span class="month-project-count">${projects.length}</span>`;
      }
      html += `</div>`;

      if (projects.length > 0) {
        html += '<div class="month-gantt-bars">';
        if (displayMode === 'personnel') {
          const personSet = new Map();
          projects.forEach(proj => {
            getProjectPeople(proj, window.__currentSettings).forEach(person => personSet.set(JSON.stringify([person.name, person.roleKey]), person));
          });
          [...personSet.values()].slice(0, 6).forEach(({ name, roleKey: role, roleLabel: label }) => {
            const c = ensureTextContrast(ROLE_COLORS[role] || '#999');
            html += `<div class="month-gantt-bar" style="background:${c};color:#fff;" title="${escapeAttr(name)} (${escapeAttr(label)})">`;
            html += `<span class="gantt-bar-name">${escapeHtml(name)}</span>`;
            html += `<span style="font-size:9px;opacity:0.8;">${escapeHtml(label)}</span>`;
            html += `</div>`;
          });
          if (personSet.size > 6) {
            html += `<div class="month-gantt-more">+${personSet.size - 6} 人</div>`;
          }
        } else {
        projects.slice(0, 6).forEach(proj => {
          const tc = TYPE_COLORS_PROXY[proj.type];
          const statusDot = STATUS_COLORS[proj.status] || STATUS_COLORS['待确认'];
          const persons = [proj.director, proj.photographer].filter(Boolean).join('/');
          html += `<div class="month-gantt-bar" style="background:${tc.bg};color:${tc.color}" title="${escapeAttr(proj.name)}">`;
          html += `<span class="gantt-bar-name">${escapeHtml(proj.name)}</span>`;
          html += `</div>`;
        });
        if (projects.length > 6) {
          html += `<div class="month-gantt-more">+${projects.length - 6} 个</div>`;
        }
        }
        html += '</div>';
      }

      html += '</div>';
    }

    html += '</div>';
    html += '</div>';
    container.innerHTML = html;

    container.querySelectorAll('.month-cell[data-date]').forEach(cell => {
      cell.addEventListener('click', () => {
        if (onJumpToWeek) onJumpToWeek(cell.dataset.date);
      });
    });
  }

  function setDisplayMode(mode) {
    displayMode = mode;
    render();
  }

  return { init, render, setDisplayMode };
}
