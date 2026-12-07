import { getProjectWorkflow, normalizeWorkflow, createWorkflowNodeId } from '../../../shared/workflow.mjs';

export function createWorkflowEditor(container) {
    let original = {};
    let opaque = false;
    let originalEndTime = '';
    let endTimeDirty = false;
    const endTimeInput = document.getElementById('project-end-time');
    endTimeInput.addEventListener('input', () => { endTimeDirty = true; });
    function addNode(node = {}) {
        const row = document.createElement('div'); row.className = 'workflow-node-row'; row.dataset.nodeId = node.id || createWorkflowNodeId();
        const input = (field, type, label) => {
            const item = document.createElement('input'); item.type = type; item.dataset.field = field;
            item.setAttribute('aria-label', label); item.placeholder = label; item.value = node[field] || (field === 'title' ? node.name : '') || ''; item.maxLength = 120;
            row.appendChild(item); return item;
        };
        input('title', 'text', '节点名称'); input('assignee', 'text', '节点负责人'); input('dueDate', 'date', '节点截止日期');
        const status = document.createElement('select'); status.dataset.field = 'status'; status.setAttribute('aria-label', '节点状态');
        const values = { todo: '待开始', doing: '进行中', done: '已完成' };
        if (node.status && !Object.hasOwn(values, node.status)) Object.defineProperty(values, node.status, { value: `历史状态：${node.status}`, enumerable: true });
        for (const [value, label] of Object.entries(values)) { const option = document.createElement('option'); option.value = value; option.textContent = label; status.appendChild(option); }
        status.value = node.status || 'todo'; row.appendChild(status);
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'btn'; remove.textContent = '移除节点'; remove.onclick = () => row.remove(); row.appendChild(remove);
        container.appendChild(row);
    }
    document.getElementById('add-workflow-node').addEventListener('click', () => {
        if (!opaque && container.children.length < 100) addNode();
    });
    return {
        load(project = {}) {
            original = normalizeWorkflow(getProjectWorkflow(project)) || {};
            opaque = (original.schemaVersion && original.schemaVersion !== 1)
                || (original.nodes && (!Array.isArray(original.nodes) || original.nodes.some(node => !node || typeof node !== 'object' || Array.isArray(node)) || original.nodes.length > 100));
            document.getElementById('project-owner').value = original.owner || '';
            document.getElementById('project-due-date').value = original.dueDate || '';
            originalEndTime = project.endTime || project.legacyFields?.endTime || '';
            endTimeDirty = false;
            endTimeInput.value = typeof originalEndTime === 'string' && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(originalEndTime) ? originalEndTime.padStart(5, '0') : '';
            container.replaceChildren();
            document.getElementById('project-owner').disabled = Boolean(opaque);
            document.getElementById('project-due-date').disabled = Boolean(opaque);
            document.getElementById('add-workflow-node').disabled = Boolean(opaque);
            if (opaque) { const message = document.createElement('p'); message.textContent = '历史扩展流程格式将原样保留，当前版本不重写该流程。'; container.appendChild(message); }
            else (original.nodes || []).forEach(addNode);
        },
        getDraftKey() {
            const owner = document.getElementById('project-owner').value;
            const dueDate = document.getElementById('project-due-date').value;
            const nodes = [...container.querySelectorAll('.workflow-node-row')].map(row => [
                row.dataset.nodeId, ...[...row.querySelectorAll('[data-field]')].map(input => input.value)
            ]);
            return JSON.stringify([owner, dueDate, nodes]);
        },
        readEndTime() { return endTimeDirty ? endTimeInput.value : originalEndTime; },
        read() {
            if (opaque) return original;
            const owner = document.getElementById('project-owner').value.trim(); const dueDate = document.getElementById('project-due-date').value;
            const nodes = [...container.querySelectorAll('.workflow-node-row')].map(row => {
                const old = (original.nodes || []).find(node => node.id === row.dataset.nodeId) || {};
                const fields = Object.fromEntries([...row.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input.value.trim()]));
                if (!fields.title) throw new Error('请填写制作节点名称，或移除空节点');
                return { ...old, ...fields, id: row.dataset.nodeId, completedAt: fields.status === 'done' ? old.completedAt || new Date().toISOString() : null };
            });
            return owner || dueDate || nodes.length || Object.keys(original).length ? { ...original, schemaVersion: 1, owner, dueDate, nodes } : undefined;
        }
    };
}
