import { escapeHtml } from './utils.js';
import { renderProjectCardIcons } from './cardIcons.js';

export function timelineHtml(entries, dates, page = 0) {
    const pageCount = Math.max(1, Math.ceil(entries.length / 10));
    page = Math.max(0, Math.min(page, pageCount - 1));
    const sorted = [...entries].sort((left, right) => left.date.localeCompare(right.date)
        || String(left.project.name).localeCompare(String(right.project.name), 'zh-CN'));
    const visible = sorted.slice(page * 10, page * 10 + 10);
    let html = pageCount > 1
        ? `<p class="ro-panorama-help">第 ${page + 1}/${pageCount} 页，导出图片包含当前页的项目。</p>` : '';
    html += `<div class="ro-panorama-scroll"><div class="ro-panorama" style="--timeline-days:${dates.length}"><div class="ro-panorama-row header"><div class="ro-panorama-name">项目 / 投放平台</div>`;
    dates.forEach(date => { html += `<div class="ro-panorama-cell">${escapeHtml(date.slice(5))}</div>`; });
    html += '</div>';
    for (const { date, project } of visible) {
        html += `<div class="ro-panorama-row"><div class="ro-panorama-name"><button type="button" class="ro-panorama-title" data-project-id="${escapeHtml(project.id)}" data-date="${escapeHtml(date)}" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</button>`;
        html += renderProjectCardIcons(project) + '</div>';
        for (const day of dates) {
            html += `<div class="ro-panorama-cell">${day === date ? '<span class="ro-milestone">拍摄排期</span>' : ''}</div>`;
        }
        html += '</div>';
    }
    html += '</div></div><div class="ro-panorama-pagination">';
    if (page > 0) html += `<button type="button" class="ro-today-btn" data-timeline-page="${page - 1}">上一页项目</button>`;
    if (page + 1 < pageCount) html += `<button type="button" class="ro-today-btn" data-timeline-page="${page + 1}">下一页项目</button>`;
    html += '</div>';
    return html;
}
