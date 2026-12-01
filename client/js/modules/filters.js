export function createDefaultFilters() {
    return {
        search: '',
        type: '',
        person: ''
    };
}

function includesIgnoreCase(source, search) {
    return String(source || '').toLowerCase().includes(String(search || '').toLowerCase());
}

export function matchesProjectFilters(project, filters, settings = {}) {
    if (!filters) {
        return true;
    }

    if (filters.search) {
        const parts = [project.name, project.location, ...getProjectPeople(project, settings).map(item => item.name)];
        Object.keys(project).forEach(k => {
            if (k !== 'name' && k !== 'location' && k !== 'customFields' && k !== 'id' && project[k]) parts.push(project[k]);
        });
        if (project.customFields) {
            for (const v of Object.values(project.customFields)) { if (v) parts.push(v); }
        }
        if (!includesIgnoreCase(parts.join(' '), filters.search)) {
            return false;
        }
    }

    if (filters.type && project.type !== filters.type) {
        return false;
    }

    if (filters.person) {
        if (!getProjectPeople(project, settings).some(item => includesIgnoreCase(item.name, filters.person))) {
            return false;
        }
    }

    return true;
}
import { getProjectPeople } from '../../../shared/personnel.mjs';
