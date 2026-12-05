export const STANDARD_ROLES = [
  { key: 'director', label: '导演', optionsKey: 'commonDirectors' }, { key: 'photographer', label: '摄影师', optionsKey: 'commonPhotographers' },
  { key: 'production', label: '制片', optionsKey: 'commonProductionFacilities' }, { key: 'rd', label: '研发', optionsKey: 'commonRdFacilities' },
  { key: 'operational', label: '运营', optionsKey: 'commonOperationalFacilities' }, { key: 'audio', label: '录音', optionsKey: 'commonAudioFacilities' }, { key: 'business', label: '商务', optionsKey: 'commonBusinessFacilities' }
];
const standardKeys = new Set(['location', ...STANDARD_ROLES.map(role => role.key)]);
export function mergeProjectRoleValues(project = {}, values = {}) {
  const result = { ...project };
  if (project.customFields) result.customFields = { ...project.customFields };
  if (project.legacyFields) result.legacyFields = { ...project.legacyFields };
  for (const [key, value] of Object.entries(values)) {
    if (standardKeys.has(key)) result[key] = value;
    else {
      result.customFields = { ...result.customFields, [key]: value };
      delete result[key];
    }
    if (result.customFields && Object.hasOwn(result.customFields, key)) result.customFields[key] = value;
    if (result.legacyFields && Object.hasOwn(result.legacyFields, key)) result.legacyFields[key] = value;
  }
  return result;
}
export function getStoredRoleValue(project, key) {
  if (project && Object.hasOwn(project, key) && (project[key] || !standardKeys.has(key))) return project[key] ?? '';
  for (const fields of [project?.customFields, project?.legacyFields]) {
    if (fields && Object.hasOwn(fields, key)) return fields[key] ?? '';
  }
  return project && Object.hasOwn(project, key) ? project[key] ?? '' : '';
}
export function parseStoredOptionValues(value, availableOptions = []) {
  const normalize = item => typeof item === 'string' ? item.trim() : '';
  const available = new Set(availableOptions.map(normalize).filter(Boolean));
  return [...new Set((Array.isArray(value) ? value : [value]).flatMap(item => {
    const name = normalize(item);
    if (!name) return [];
    return available.has(name) ? [name] : name.split(/[、,，;；/|]+/).map(normalize).filter(Boolean);
  }))];
}
export function getRoleDefinitions(settings = {}) {
  const configured = Array.isArray(settings.roleCategories) ? settings.roleCategories : [];
  return [...configured, ...STANDARD_ROLES].filter((role, index, all) => role.key !== 'location'
    && all.findIndex(item => item.key === role.key) === index);
}
export function getProjectPeople(project, settings = {}) {
  const people = [];
  for (const role of getRoleDefinitions(settings)) {
    const options = settings.customRoleOptions?.[role.key] || settings[role.optionsKey] || [];
    for (const name of parseStoredOptionValues(getStoredRoleValue(project, role.key), options)) {
      people.push({ name, roleKey: role.key, roleLabel: role.label });
    }
  }
  if (project.laodao) people.push({ name: '姜轩', roleKey: 'laodao', roleLabel: '出镜' });
  return people;
}
