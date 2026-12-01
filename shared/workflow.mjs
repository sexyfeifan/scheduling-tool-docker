export function getProjectWorkflow(project = {}) {
    const value = project.workflow ?? project.legacyFields?.workflow;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
export function createWorkflowNodeId() {
    return `node_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(16).slice(2)}`}`;
}
export function workflowSummary(project) {
    const workflow = getProjectWorkflow(project);
    const nodes = Array.isArray(workflow.nodes) ? workflow.nodes.filter(node => node && typeof node === 'object' && !Array.isArray(node)) : [];
    return { owner: typeof workflow.owner === 'string' ? workflow.owner : '', dueDate: workflow.dueDate || '',
        total: nodes.length, done: nodes.filter(node => node.status === 'done').length };
}
export function normalizeWorkflow(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    // 可选增量字段：保留未知字段/未来格式，不为旧项目强制制造节点。
    const result = JSON.parse(JSON.stringify(raw));
    if (Array.isArray(result.nodes)) result.nodes = result.nodes.map(node => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
        return { ...node, id: node.id || createWorkflowNodeId() };
    });
    return result;
}
export function getTimeWindow(date, project) {
    const clock = value => typeof value === 'string' && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(value);
    const endTime = project.endTime ?? project.legacyFields?.endTime;
    if (!clock(project.startTime) || !clock(endTime)) return null;
    const minutes = value => { const [h, m] = value.split(':').map(Number); return h * 60 + m; };
    const base = Date.parse(`${date}T00:00:00Z`);
    const start = base + minutes(project.startTime) * 60000;
    let end = base + minutes(endTime) * 60000;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (end <= start) end += 86400000;
    return { start, end };
}
