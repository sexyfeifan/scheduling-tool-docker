export function renderProjectConflict({ draft, schedules: scheduleData, onReload }) {
    const panel = document.getElementById('project-conflict-panel');
    panel.replaceChildren(); panel.hidden = false;
    let latest = null;
    for (const [date, projects] of Object.entries(scheduleData)) {
        const index = projects.findIndex(project => project.id === draft.id);
        if (index >= 0) { latest = { date, index, project: projects[index] }; break; }
    }
    const message = document.createElement('p');
    message.textContent = latest ? '服务器内容已变化。草稿未覆盖服务器，可展开对比，或确认放弃草稿后载入最新内容。'
        : '项目可能已移动或删除，或最新数据尚未加载成功。草稿仍保留，请先重试同步；不会自动覆盖。';
    panel.appendChild(message);
    const details = document.createElement('details'); const summary = document.createElement('summary');
    summary.textContent = '展开草稿与服务器内容对比'; details.appendChild(summary);
    const content = document.createElement('pre'); content.textContent = JSON.stringify({ 我的草稿: draft, 服务器最新: latest?.project || null }, null, 2);
    details.appendChild(content); panel.appendChild(details);
    if (latest) {
        const reload = document.createElement('button'); reload.type = 'button'; reload.className = 'btn'; reload.textContent = '放弃草稿，载入最新';
        reload.onclick = () => { if (window.confirm('确定放弃当前未保存草稿，并载入服务器最新内容？')) onReload(draft.id); };
        panel.appendChild(reload);
    }
}
