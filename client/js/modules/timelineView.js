import { escapeHtml } from './utils.js';
import { renderProjectCardIcons } from './cardIcons.js';
import { getProjectWorkflow, workflowSummary } from '../../../shared/workflow.mjs';

export function timelineEntries(schedules, start, end, matches = () => true) {
    const entries = [];
    for (const [date, projects] of Object.entries(schedules)) for (const project of projects) {
        if (!matches(project)) continue;
        const workflow = getProjectWorkflow(project);
        const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.filter(node => node && typeof node === 'object') : [];
        const inRange = value => typeof value === 'string' && value >= start && value <= end;
        const ongoing = date <= end && !['取消', '已完成'].includes(project.status) && nodes.some(node => node.status !== 'done');
        if (inRange(date) || inRange(workflow.dueDate) || nodes.some(node => inRange(node.dueDate) || inRange(typeof node.completedAt === 'string' ? node.completedAt.slice(0, 10) : '')) || ongoing) entries.push({ date, project });
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date) || String(a.project.name).localeCompare(String(b.project.name), 'zh-CN'));
}

export function timelineHtml(entries, dates, page = 0) {
    const pageCount = Math.max(1, Math.ceil(entries.length / 10));
    page = Math.max(0, Math.min(page, pageCount - 1));
    const visible = entries.slice(page * 10, page * 10 + 10);
    let html = `<p class="ro-panorama-help">项目 / 制作节点 · 第 ${page + 1}/${pageCount} 页，每页最多 10 个项目，导出仅包含当前页。未设置节点日期的流程显示在左栏。</p>`;
    html += `<div class="ro-panorama-scroll"><div class="ro-panorama" style="--timeline-days:${dates.length}"><div class="ro-panorama-row header"><div class="ro-panorama-name">项目 / 制作节点</div>`;
    dates.forEach(date => { html += `<div class="ro-panorama-cell">${escapeHtml(date.slice(5))}</div>`; }); html += '</div>';
    for (const { date, project } of visible) {
        const workflow = getProjectWorkflow(project), progress = workflowSummary(project);
        const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.filter(node => node && typeof node === 'object') : [];
        html += `<div class="ro-panorama-row"><div class="ro-panorama-name"><button type="button" class="ro-panorama-title" data-project-id="${escapeHtml(project.id)}" data-date="${escapeHtml(date)}" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</button>`;
        html += renderProjectCardIcons(project);
        html += `<small>${progress.total ? `完成 ${progress.done}/${progress.total} 个节点` : '未设置制作节点'}${progress.owner ? ` · ${escapeHtml(progress.owner)}` : ''}</small></div>`;
        dates.forEach(day => { html += `<div class="ro-panorama-cell">${day === date ? '<span class="ro-milestone">拍摄排期</span>' : ''}${day === workflow.dueDate ? '<span class="ro-milestone due">项目截止</span>' : ''}</div>`; }); html += '</div>';
        nodes.slice(0, 100).forEach(node => {
            const statuses = { todo: '待开始', doing: '进行中', done: '已完成' };
            const status = Object.hasOwn(statuses, node.status) ? statuses[node.status] : '历史状态';
            html += `<div class="ro-panorama-row node"><div class="ro-panorama-name"><strong>${escapeHtml(node.title || node.name || '未命名节点')}</strong><small>${escapeHtml(node.assignee || '未设负责人')} · ${status}${node.dueDate ? '' : ' · 未设日期'}</small></div>`;
            dates.forEach(day => { html += `<div class="ro-panorama-cell">${node.dueDate === day ? `<span class="ro-milestone ${node.status === 'done' ? 'done' : 'due'}">${status}</span>` : ''}</div>`; }); html += '</div>';
        });
        if (nodes.length > 100) html += `<p>该项目还有 ${nodes.length - 100} 个历史扩展节点，完整数据仍保留在项目与备份中。</p>`;
    }
    html += '</div></div><div class="ro-panorama-pagination">';
    if (page > 0) html += `<button type="button" class="ro-today-btn" data-timeline-page="${page - 1}">上一页项目</button>`;
    if (page + 1 < pageCount) html += `<button type="button" class="ro-today-btn" data-timeline-page="${page + 1}">下一页项目</button>`;
    html += '</div>';
    return html;
}
