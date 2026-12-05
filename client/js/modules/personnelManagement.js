import { getRoleDefinitions } from '../../../shared/personnel.mjs';

const ROLE_COLORS = { director: '#3B82F6', photographer: '#10B981', production: '#F59E0B', rd: '#8B5CF6', operational: '#EC4899', audio: '#06B6D4', business: '#F97316' };

export function getPersonnelChoices(settings) {
    return getRoleDefinitions(settings).flatMap(role => {
        const custom = settings.customRoleOptions?.[role.key] || [];
        const names = custom.length ? custom : settings[role.optionsKey] || [];
        return [...new Set(names)].map(name => ({ name, roleKey: role.key, roleLabel: role.label,
            color: Object.hasOwn(ROLE_COLORS, role.key) ? ROLE_COLORS[role.key] : '#999' }));
    });
}

// Treat names and role labels as text. Select values use JSON rather than an
// HTML attribute or a separator that could occur in a historical person's name.
export function renderPersonnelChoices(container, select, persons) {
    container.replaceChildren(); select.replaceChildren();
    const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = '-- 选择人员 --'; select.appendChild(placeholder);
    persons.forEach(person => {
        const value = JSON.stringify({ name: person.name, roleKey: person.roleKey });
        const card = document.createElement('span'); card.className = 'person-card-item'; card.dataset.value = value;
        const dot = document.createElement('span'); dot.className = 'person-card-dot'; dot.style.background = person.color;
        const name = document.createElement('span'); name.textContent = person.name;
        const role = document.createElement('span'); role.style.cssText = 'font-size:10px;color:#9f927d;'; role.textContent = person.roleLabel;
        card.append(dot, name, role);
        card.addEventListener('click', () => {
            container.querySelectorAll('.person-card-item').forEach(item => item.classList.remove('selected'));
            card.classList.add('selected'); select.value = value;
        });
        container.appendChild(card);
        const option = document.createElement('option'); option.value = value; option.textContent = `${person.name} (${person.roleLabel})`; select.appendChild(option);
    });
}
