import { escapeHtml, formatDate, getMonday } from './modules/utils.js';
import { minutesSinceMidnight } from './modules/date.js';
import { renderProjectCardIcons, waitForCardIcons } from './modules/cardIcons.js';
import { getStoredRoleValue } from './modules/formValues.js';
import { getProjectPeople } from '../../shared/personnel.mjs';
import { captureImagePages, showImagePages } from './modules/exportImage.js';
import { getProjectWorkflow, workflowSummary } from '../../shared/workflow.mjs';
import { timelineEntries, timelineHtml } from './modules/timelineView.js';
import { createLoadCoordinator } from './modules/loadState.js';

const DEFAULT_ROLE_CATEGORIES = [
    { key: 'director', label: '导演' },
    { key: 'photographer', label: '摄影师' },
    { key: 'production', label: '制片' },
    { key: 'rd', label: '研发' },
    { key: 'operational', label: '运营' },
    { key: 'audio', label: '录音' },
    { key: 'business', label: '商务' }
];

const TYPE_COLORS = {
    '平面': '#10b981',
    '视频': '#ec4899',
    '直播': '#3b82f6',
    '试做': '#8b5cf6',
    '特殊': '#f97316'
};
const EXTRA_COLORS = ['#0ea5e9', '#d946ef', '#84cc16', '#f59e0b', '#14b8a6', '#6366f1', '#ef4444'];
const ROLE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#64748b'];
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const state = {
    activeView: 'week',
    anchorDate: startOfDay(new Date()),
    schedules: {},
    settings: {},
    search: '',
    status: '',
    version: '',
    generatedAt: '',
    loaded: false,
    timelinePage: 0
};

const elements = {
    board: document.querySelector('.ro-board'),
    connection: document.getElementById('connection-state'),
    exportButton: document.getElementById('export-image'),
    lastUpdated: document.getElementById('last-updated'),
    legend: document.getElementById('type-legend'),
    rangeSubtitle: document.getElementById('range-subtitle'),
    rangeTitle: document.getElementById('range-title'),
    refreshButton: document.getElementById('refresh-data'),
    root: document.getElementById('view-root'),
    search: document.getElementById('schedule-search'),
    status: document.getElementById('status-filter'),
    toast: document.getElementById('ro-toast'),
    version: document.getElementById('version-label'),
    viewDescription: document.getElementById('view-description'),
    viewTitle: document.getElementById('view-title')
};

const sharePath = window.location.pathname.replace(/^\/+|\/+$/g, '');
const shareToken = new URLSearchParams(window.location.search).get('token') || '';
let personnelColumnWidth = 180;
try { const value = Number(window.localStorage?.getItem('scheduling-personnel-column-width')); if ([140, 180, 240].includes(value)) personnelColumnWidth = value; } catch (_) { /* Private browsing can disable storage. */ }
document.getElementById('personnel-column-width').value = String(personnelColumnWidth);
document.body.style.setProperty?.('--person-day-width', `${personnelColumnWidth}px`);
let eventSource = null;
let refreshTimer = null;
let searchTimer = null;
let toastTimer = null;
let lastPayload = null, lastEtag = '';

const dataLoader = createLoadCoordinator({
    async request() {
        const response = await fetch(`/api/share/bootstrap?${shareQuery()}`, {
            headers: { Accept: 'application/json', ...(lastEtag ? { 'If-None-Match': lastEtag } : {}) }, cache: 'no-store'
        });
        if (response.status === 304 && lastPayload) return { ...lastPayload, unchanged: true };
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || '无法读取分享排期');
        payload.responseEtag = response.headers?.get('etag') || '';
        return payload;
    },
    onData(payload) {
        if (payload.unchanged) return;
        lastPayload = payload; lastEtag = payload.responseEtag || '';
        state.schedules = payload.schedules || {};
        state.settings = payload.settings || {};
        state.version = payload.version || '';
        state.generatedAt = payload.generatedAt || new Date().toISOString();
        state.loaded = true;
        elements.version.textContent = state.version ? `v${state.version} · 独立只读工作台` : '独立只读工作台';
        elements.lastUpdated.textContent = `最后同步：${new Date(state.generatedAt).toLocaleString('zh-CN', { hour12: false })}`;
        render();
        if (!eventSource) connectEvents();
    },
    onStatus(status, error) {
        elements.refreshButton.classList.toggle('loading', status === 'loading');
        elements.board.setAttribute('aria-busy', String(status === 'loading'));
        if (status === 'fresh') setConnection('实时同步', 'online');
        if (status === 'error') {
            if (!state.loaded) showAccessError(error);
            else { setConnection('同步中断', 'offline'); showToast(error.message || '刷新失败'); }
        }
    }
});

function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date, days) {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
}

function addMonths(date, months) {
    const next = new Date(date.getFullYear(), date.getMonth() + months, 1);
    return next;
}

function parseDate(value) {
    const [year, month, day] = String(value).split('-').map(Number);
    return new Date(year, month - 1, day);
}

function dateLabel(date, includeYear = true) {
    return `${includeYear ? `${date.getFullYear()}年` : ''}${date.getMonth() + 1}月${date.getDate()}日`;
}

function monthLabel(date) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

function formatRange(start, end) {
    if (start.getFullYear() === end.getFullYear()) {
        return `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 — ${end.getMonth() + 1}月${end.getDate()}日`;
    }
    return `${dateLabel(start)} — ${dateLabel(end)}`;
}

function shareQuery() {
    const query = new URLSearchParams({ path: sharePath });
    if (shareToken) query.set('token', shareToken);
    return query.toString();
}

function roleCategories() {
    const configured = Array.isArray(state.settings.roleCategories)
        ? state.settings.roleCategories.filter((role) => role && role.key && role.key !== 'location')
        : [];
    return configured.length > 0 ? configured : DEFAULT_ROLE_CATEGORIES;
}

function splitNames(value) {
    const values = Array.isArray(value) ? value : [value];
    return [...new Set(values
        .flatMap((item) => typeof item === 'string' ? item.split(/[、,，;；/|]+/) : [])
        .map((item) => item.trim())
        .filter(Boolean))];
}

function projectPeople(project) {
    return getProjectPeople(project, state.settings).map(item => ({ name: item.name, role: item.roleLabel, key: item.roleKey }));
}

function typeColor(type) {
    if (Object.hasOwn(state.settings.typeColors || {}, type)) return state.settings.typeColors[type];
    if (Object.hasOwn(TYPE_COLORS, type)) return TYPE_COLORS[type];
    const value = String(type || '其他');
    let hash = 0;
    for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash) + value.charCodeAt(index);
    return EXTRA_COLORS[Math.abs(hash) % EXTRA_COLORS.length];
}

function hexToRgba(hex, alpha) {
    const normalized = hex.replace('#', '');
    const value = Number.parseInt(normalized, 16);
    const red = (value >> 16) & 255;
    const green = (value >> 8) & 255;
    const blue = value & 255;
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function projectMatches(project) {
    if (state.status && project.status !== state.status) return false;
    if (!state.search) return true;
    const roleValues = projectPeople(project).map(person => person.name);
    const workflow = getProjectWorkflow(project);
    const haystack = [
        project.name, project.location, project.type, project.status, project.startTime,
        project.advertiserNo, ...roleValues, ...(project.platforms || []), workflow.owner,
        ...(Array.isArray(workflow.nodes) ? workflow.nodes.flatMap(node => node && typeof node === 'object' ? [node.title, node.assignee] : []) : [])
    ].flat().filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(state.search.toLowerCase());
}

function projectsForDate(date) {
    return (state.schedules[formatDate(date)] || []).filter(projectMatches);
}

function currentRange() {
    if (state.activeView === 'day') return [state.anchorDate, state.anchorDate];
    if (state.activeView === 'week') {
        const monday = getMonday(state.anchorDate);
        return [monday, addDays(monday, 6)];
    }
    const start = new Date(state.anchorDate.getFullYear(), state.anchorDate.getMonth(), 1);
    return [start, new Date(state.anchorDate.getFullYear(), state.anchorDate.getMonth() + 1, 0)];
}

function entriesInRange(start, end) {
    const entries = [];
    for (let date = new Date(start); date <= end; date = addDays(date, 1)) {
        projectsForDate(date).forEach((project) => entries.push({ date: formatDate(date), project }));
    }
    return entries;
}

function cardHtml(project, date) {
    const color = typeColor(project.type);
    const people = projectPeople(project).map((item) => item.name).slice(0, 4).join('、');
    const chips = [
        project.startTime ? `<span class="ro-chip ro-card-time">${escapeHtml(project.startTime)}</span>` : '',
        project.status ? `<span class="ro-chip">${escapeHtml(project.status)}</span>` : '',
        project.location ? `<span class="ro-chip">${escapeHtml(project.location)}</span>` : ''
    ].filter(Boolean).join('');
    const mediaBadges = renderProjectCardIcons(project);
    const progress = workflowSummary(project);
    return `
        <button type="button" class="ro-card ${project.status === '取消' ? 'cancelled' : ''}"
            data-project-id="${escapeHtml(project.id || '')}" data-date="${escapeHtml(date)}"
            style="--card-color:${color};--card-bg:${hexToRgba(color, 0.105)}">
            <span class="ro-card-title">${escapeHtml(project.name || '未命名项目')}</span>
            ${chips ? `<span class="ro-card-meta">${chips}</span>` : ''}
            ${people ? `<span class="ro-card-people">${escapeHtml(people)}</span>` : ''}
            ${mediaBadges}
            ${progress.total ? `<span class="ro-card-people">制作节点 ${progress.done}/${progress.total}</span>` : ''}
        </button>`;
}

function emptyHtml(message) {
    return `<div class="ro-empty"><strong>暂无排期</strong><p>${escapeHtml(message)}</p></div>`;
}

function renderWeek() {
    const monday = getMonday(state.anchorDate);
    let html = '<div class="ro-week-scroll"><div class="ro-week-grid">';
    for (let index = 0; index < 7; index += 1) {
        const date = addDays(monday, index);
        const dateString = formatDate(date);
        const projects = projectsForDate(date);
        const today = dateString === formatDate(new Date());
        const weekend = date.getDay() === 0 || date.getDay() === 6;
        html += `<section class="ro-week-day ${today ? 'today' : ''} ${weekend ? 'weekend' : ''}">`;
        html += `<header class="ro-day-head"><strong>${WEEKDAYS[date.getDay()]} · ${date.getMonth() + 1}/${date.getDate()}</strong><span>${projects.length} 个项目${today ? ' · 今天' : ''}</span></header>`;
        html += '<div class="ro-day-stack">';
        html += projects.length > 0
            ? projects.map((project) => cardHtml(project, dateString)).join('')
            : '<div class="ro-empty" style="min-height:150px"><p>当天暂无排期</p></div>';
        html += '</div></section>';
    }
    html += '</div></div>';
    elements.root.innerHTML = html;
}

function renderDay() {
    const projects = projectsForDate(state.anchorDate)
        .slice()
        .sort((left, right) => minutesSinceMidnight(left.startTime) - minutesSinceMidnight(right.startTime));
    const dateString = formatDate(state.anchorDate);
    let html = '<div class="ro-day-view">';
    html += `<aside class="ro-day-summary"><span class="ro-big-day">${state.anchorDate.getDate()}</span><div><strong>${WEEKDAYS[state.anchorDate.getDay()]}</strong><p>${monthLabel(state.anchorDate)} · ${projects.length} 个项目</p></div></aside>`;
    if (projects.length === 0) {
        html += emptyHtml('这一天没有符合当前筛选条件的项目');
    } else {
        html += '<div class="ro-timeline">';
        projects.forEach((project) => {
            html += `<div class="ro-timeline-item"><div class="ro-timeline-time">${escapeHtml(project.startTime || '待定')}</div>${cardHtml(project, dateString)}</div>`;
        });
        html += '</div>';
    }
    html += '</div>';
    elements.root.innerHTML = html;
}

function renderMonth() {
    const year = state.anchorDate.getFullYear();
    const month = state.anchorDate.getMonth();
    const first = new Date(year, month, 1);
    const gridStart = addDays(first, -first.getDay());
    let html = '<div class="ro-month"><div class="ro-month-weekdays">';
    ['日', '一', '二', '三', '四', '五', '六'].forEach((day) => { html += `<span>周${day}</span>`; });
    html += '</div><div class="ro-month-grid">';

    for (let index = 0; index < 42; index += 1) {
        const date = addDays(gridStart, index);
        const dateString = formatDate(date);
        const projects = projectsForDate(date);
        const outside = date.getMonth() !== month;
        const today = dateString === formatDate(new Date());
        html += `<section class="ro-month-cell ${outside ? 'outside' : ''} ${today ? 'today' : ''}">`;
        html += `<button type="button" class="ro-month-date" data-open-day="${dateString}"><span>${date.getDate()}</span><span>${projects.length ? `${projects.length}项` : ''}</span></button>`;
        html += '<div class="ro-month-projects">';
        projects.slice(0, 5).forEach((project) => {
            const color = typeColor(project.type);
            html += `<button type="button" class="ro-month-project" data-project-id="${escapeHtml(project.id || '')}" data-date="${dateString}" style="--card-color:${color};--card-bg:${hexToRgba(color, 0.13)}">${escapeHtml(project.name || '未命名项目')}</button>`;
        });
        if (projects.length > 5) html += `<span class="ro-month-more">还有 ${projects.length - 5} 个项目</span>`;
        html += '</div></section>';
    }
    html += '</div></div>';
    elements.root.innerHTML = html;
    elements.root.querySelectorAll('[data-open-day]').forEach((button) => {
        button.addEventListener('click', () => {
            state.anchorDate = parseDate(button.dataset.openDay);
            switchView('day');
        });
    });
}

function renderPersonnel() {
    const [start, end] = currentRange();
    const dates = [];
    for (let date = new Date(start); date <= end; date = addDays(date, 1)) dates.push(new Date(date));

    const people = new Map();
    entriesInRange(start, end).forEach(({ date, project }) => {
        projectPeople(project).forEach((person) => {
            const key = `${person.key}:${person.name}`;
            if (!people.has(key)) people.set(key, { ...person, dates: new Map() });
            const entry = people.get(key);
            if (!entry.dates.has(date)) entry.dates.set(date, []);
            entry.dates.get(date).push(project);
        });
    });

    if (people.size === 0) {
        elements.root.innerHTML = emptyHtml('当前月份没有符合筛选条件的人员排期');
        return;
    }

    const rows = [...people.values()].sort((left, right) => left.role.localeCompare(right.role, 'zh-CN') || left.name.localeCompare(right.name, 'zh-CN'));
    let html = `<div class="ro-personnel-scroll"><div class="ro-personnel-table" style="--days:${dates.length}">`;
    html += '<div class="ro-personnel-row header"><div class="ro-person-cell name">人员 / 职能</div>';
    dates.forEach((date) => { html += `<div class="ro-person-cell">${date.getMonth() + 1}/${date.getDate()}<br>${WEEKDAYS[date.getDay()].replace('周', '')}</div>`; });
    html += '</div>';

    rows.forEach((person, rowIndex) => {
        html += '<div class="ro-personnel-row">';
        html += `<div class="ro-person-cell name"><i class="ro-role-dot" style="background:${ROLE_COLORS[rowIndex % ROLE_COLORS.length]}"></i><span>${escapeHtml(person.name)}<small class="ro-role-name">${escapeHtml(person.role)}</small></span></div>`;
        dates.forEach((date) => {
            const dateString = formatDate(date);
            const projects = person.dates.get(dateString) || [];
            const classes = [dateString === formatDate(new Date()) ? 'today' : '', [0, 6].includes(date.getDay()) ? 'weekend' : ''].filter(Boolean).join(' ');
            html += `<div class="ro-person-cell ${classes}">`;
            projects.forEach((project) => {
                const color = typeColor(project.type);
                const projectName = project.name || '未命名项目';
                html += `<button type="button" class="ro-person-tag" data-project-id="${escapeHtml(project.id || '')}" data-date="${dateString}" title="${escapeHtml(projectName)}" style="--card-bg:${hexToRgba(color, 0.14)}">${escapeHtml(projectName)}</button>`;
            });
            html += '</div>';
        });
        html += '</div>';
    });
    html += '</div></div>';
    elements.root.innerHTML = html;
}

function renderHeader(entries, start, end) {
    const labels = {
        day: ['日排期', '按时间查看当天项目详情'],
        week: ['周排期', '按日期查看本周全部项目'],
        month: ['月排期', '快速浏览整月项目分布'],
        personnel: ['人员排期', '按人员查看整月工作安排'],
        timeline: ['全景制作时间轴', '按项目与制作节点查看拍摄、渠道、负责人及截止进度']
    };
    const [title, description] = labels[state.activeView];
    elements.viewTitle.textContent = title;
    elements.viewDescription.textContent = description;
    elements.rangeTitle.textContent = start.getTime() === end.getTime() ? `${dateLabel(start)} ${WEEKDAYS[start.getDay()]}` : formatRange(start, end);
    elements.rangeSubtitle.textContent = state.search || state.status
        ? '当前统计已应用搜索或状态筛选'
        : '排期变化会通过实时连接自动更新';

    const confirmed = entries.filter(({ project }) => project.status === '已确认').length;
    const pending = entries.filter(({ project }) => project.status === '待确认').length;
    const people = new Set(entries.flatMap(({ project }) => projectPeople(project).map((item) => item.name)));
    document.getElementById('stat-projects').textContent = String(entries.length);
    document.getElementById('stat-confirmed').textContent = String(confirmed);
    document.getElementById('stat-pending').textContent = String(pending);
    document.getElementById('stat-people').textContent = String(people.size);

    const types = [...new Set(entries.map(({ project }) => project.type).filter(Boolean))].slice(0, 7);
    elements.legend.innerHTML = types.map((type) => `<span><i style="background:${typeColor(type)}"></i>${escapeHtml(type)}</span>`).join('');
}

function wireProjectDetails() {
    elements.root.querySelectorAll('[data-project-id][data-date]').forEach((button) => {
        button.addEventListener('click', () => showProjectDetail(button.dataset.date, button.dataset.projectId));
    });
}

function render() {
    document.getElementById('personnel-width-control').hidden = state.activeView !== 'personnel';
    if (!state.loaded) return;
    const [start, end] = currentRange();
    const entries = state.activeView === 'timeline' ? timelineEntries(state.schedules, formatDate(start), formatDate(end), projectMatches) : entriesInRange(start, end);
    renderHeader(entries, start, end);
    if (state.activeView === 'day') renderDay();
    if (state.activeView === 'week') renderWeek();
    if (state.activeView === 'month') renderMonth();
    if (state.activeView === 'personnel') renderPersonnel();
    if (state.activeView === 'timeline') {
        const dates = []; for (let date = new Date(start); date <= end; date = addDays(date, 1)) dates.push(formatDate(date));
        elements.root.innerHTML = timelineHtml(entries, dates, state.timelinePage);
        elements.root.querySelectorAll('[data-timeline-page]').forEach(button => button.addEventListener('click', () => { state.timelinePage = Number(button.dataset.timelinePage); render(); }));
    }
    wireProjectDetails();
    elements.board.setAttribute('aria-busy', 'false');
}

function showProjectDetail(date, projectId) {
    const project = (state.schedules[date] || []).find((item) => String(item.id || '') === String(projectId || ''));
    if (!project) return;
    const dialog = document.getElementById('project-detail');
    const detailDate = parseDate(date);
    document.getElementById('detail-date').textContent = `${dateLabel(detailDate)} ${WEEKDAYS[detailDate.getDay()]}`;
    document.getElementById('detail-title').textContent = project.name || '项目详情';

    const fields = [];
    if (project.startTime) fields.push(['开始时间', project.startTime]);
    if (project.location) fields.push(['拍摄地点', project.location]);
    if (project.type) fields.push(['项目类型', project.type]);
    if (project.advertiserNo) fields.push(['项目编号', project.advertiserNo]);
    roleCategories().forEach((role) => {
        const value = getStoredRoleValue(project, role.key);
        if (value) fields.push([role.label, value]);
    });
    if (project.laodao) fields.push(['出镜', '姜轩']);
    if (Array.isArray(project.platforms) && project.platforms.length) fields.push(['投放平台', project.platforms.join('、')]);
    if (Array.isArray(project.orientations) && project.orientations.length) fields.push(['拍摄方向', project.orientations.join('、')]);
    const workflow = getProjectWorkflow(project);
    if (workflow.owner) fields.push(['项目负责人', workflow.owner]);
    if (workflow.dueDate) fields.push(['项目截止日期', workflow.dueDate]);
    if (project.endTime) fields.push(['结束时间', project.endTime]);
    if (Array.isArray(workflow.nodes)) workflow.nodes.forEach(node => {
        if (node && typeof node === 'object') fields.push([`制作节点：${node.title || node.name || '未命名'}`,
            [({ todo: '待开始', doing: '进行中', done: '已完成' })[node.status] || node.status, node.assignee, node.dueDate].filter(Boolean).join(' · ')]);
    });

    const color = typeColor(project.type);
    document.getElementById('detail-content').innerHTML = `
        <div class="ro-detail-status">
            <span class="ro-chip" style="color:${color};background:${hexToRgba(color, 0.12)}">${escapeHtml(project.type || '未分类')}</span>
            <span class="ro-chip">${escapeHtml(project.status || '待确认')}</span>
            ${project.isAdvertiser ? '<span class="ro-chip">广告商单</span>' : ''}
        </div>
        <div class="ro-detail-grid">
            ${fields.length ? fields.map(([label, value]) => `<div class="ro-detail-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('') : '<div class="ro-detail-field wide"><span>项目信息</span><strong>暂无更多详情</strong></div>'}
        </div>`;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
}

function setConnection(text, status = '') {
    elements.connection.textContent = text;
    elements.connection.classList.remove('online', 'offline');
    if (status) elements.connection.classList.add(status);
}

function showToast(message) {
    clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.classList.add('show');
    toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 2600);
}

function showAccessError(error) {
    state.loaded = false;
    elements.board.setAttribute('aria-busy', 'false');
    elements.root.innerHTML = `<div class="ro-access-error"><div class="ro-error-code">!</div><strong>无法打开只读排期</strong><p>${escapeHtml(error.message || '分享链接无效或已停用')}</p></div>`;
    elements.rangeTitle.textContent = '分享链接不可用';
    elements.rangeSubtitle.textContent = '请联系排期管理员获取新的只读地址';
    ['stat-projects', 'stat-confirmed', 'stat-pending', 'stat-people'].forEach((id) => { document.getElementById(id).textContent = '—'; });
    setConnection('连接不可用', 'offline');
}

async function loadData({ silent = false } = {}) {
    const loaded = await dataLoader.load();
    if (loaded && !silent) showToast('排期已更新');
    return loaded;
}

function connectEvents() {
    if (eventSource) eventSource.close();
    eventSource = new EventSource(`/api/share/events?${shareQuery()}`);
    eventSource.onopen = () => { setConnection('实时同步', 'online'); loadData({ silent: true }); };
    eventSource.onmessage = () => {
        dataLoader.invalidate();
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => loadData({ silent: true }), 180);
    };
    eventSource.onerror = () => setConnection('正在重连', 'offline');
}

function switchView(view) {
    if (!['day', 'week', 'month', 'personnel', 'timeline'].includes(view)) return;
    state.timelinePage = 0;
    state.activeView = view;
    document.querySelectorAll('[data-view]').forEach((button) => {
        const active = button.dataset.view === view;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
    render();
}

function navigate(direction) {
    state.timelinePage = 0;
    if (state.activeView === 'day') state.anchorDate = addDays(state.anchorDate, direction);
    else if (state.activeView === 'week') state.anchorDate = addDays(state.anchorDate, direction * 7);
    else state.anchorDate = addMonths(state.anchorDate, direction);
    render();
}

async function exportCurrentView() {
    if (!window.html2canvas) {
        showToast('图片组件尚未加载，请稍后再试');
        return;
    }
    elements.exportButton.disabled = true;
    elements.exportButton.textContent = '生成中…';
    document.body.classList.add('exporting');
    const target = document.getElementById('readonly-capture');
    const previousStyles = {
        board: elements.board.style.cssText,
        root: elements.root.style.cssText,
        target: target.style.cssText
    };
    try {
        const exportWidth = Math.max(target.scrollWidth, elements.root.scrollWidth + 128);
        target.style.width = `${exportWidth}px`;
        target.style.maxWidth = 'none';
        elements.board.style.overflow = 'visible';
        elements.root.style.overflow = 'visible';
        await waitForCardIcons(target);
        const baseScale = window.innerWidth <= 720 ? 1.4 : 2;
        const pages = await captureImagePages(target, { scale: baseScale, backgroundColor: '#f4f0e7' });
        showImagePages(pages, `只读排期_${state.activeView}`);
        showToast('当前视图图片已生成，可逐张下载');
    } catch (error) {
        console.error('只读排期导出失败:', error);
        showToast('图片生成失败，请使用打印功能');
    } finally {
        target.style.cssText = previousStyles.target;
        elements.board.style.cssText = previousStyles.board;
        elements.root.style.cssText = previousStyles.root;
        document.body.classList.remove('exporting');
        elements.exportButton.disabled = false;
        elements.exportButton.textContent = '导出';
    }
}

function setupInteractions() {
    document.getElementById('personnel-column-width').addEventListener('change', event => {
        const width = Number(event.target.value);
        if (![140, 180, 240].includes(width)) return;
        personnelColumnWidth = width;
        document.body.style.setProperty('--person-day-width', `${width}px`);
        try { window.localStorage?.setItem('scheduling-personnel-column-width', String(width)); } catch (_) { /* Keep the in-memory preference. */ }
    });
    document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
    document.getElementById('date-prev').addEventListener('click', () => navigate(-1));
    document.getElementById('date-next').addEventListener('click', () => navigate(1));
    document.getElementById('date-today').addEventListener('click', () => {
        state.anchorDate = startOfDay(new Date());
        render();
    });
    elements.search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            state.search = elements.search.value.trim();
            state.timelinePage = 0;
            render();
        }, 120);
    });
    elements.status.addEventListener('change', () => {
        state.status = elements.status.value;
        state.timelinePage = 0;
        render();
    });
    elements.refreshButton.addEventListener('click', () => loadData());
    elements.exportButton.addEventListener('click', exportCurrentView);
    document.getElementById('print-view').addEventListener('click', () => window.print());
    const dialog = document.getElementById('project-detail');
    document.getElementById('detail-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
    });
    document.addEventListener('keydown', (event) => {
        if (event.target.matches('input, select, textarea') || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === 'ArrowLeft') navigate(-1);
        if (event.key === 'ArrowRight') navigate(1);
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && state.loaded) loadData({ silent: true });
    });
}

setupInteractions();
loadData();
