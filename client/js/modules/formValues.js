const PERSONNEL_SEPARATOR = /[、,，;；/|]+/;
const STANDARD_ROLES = new Set(['location', 'director', 'photographer', 'production', 'rd', 'operational', 'audio', 'business']);

export function getStoredRoleValue(project, key) {
  // 旧数据的标准字段可能为空，而人员实际保存在扩展字段中。
  if (project && Object.hasOwn(project, key) && (project[key] || !STANDARD_ROLES.has(key))) return project[key] ?? '';
  for (const fields of [project?.customFields, project?.legacyFields]) {
    if (fields && Object.hasOwn(fields, key)) return fields[key] ?? '';
  }
  return project?.[key] ?? '';
}

export function mergeProjectRoleValues(project = {}, values = {}) {
  const result = { ...project };
  if (project.customFields) result.customFields = { ...project.customFields };
  if (project.legacyFields) result.legacyFields = { ...project.legacyFields };
  for (const [key, value] of Object.entries(values)) {
    if (STANDARD_ROLES.has(key)) result[key] = value;
    else {
      result.customFields = { ...result.customFields, [key]: value };
      delete result[key];
    }
    // 同一字段可能在旧备份的多个位置出现；显式清空不能复活旧值。
    if (result.customFields && Object.hasOwn(result.customFields, key)) result.customFields[key] = value;
    if (result.legacyFields && Object.hasOwn(result.legacyFields, key)) result.legacyFields[key] = value;
  }
  return result;
}

function normalizeValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseStoredOptionValues(value, availableOptions = []) {
  const available = new Set((availableOptions || []).map(normalizeValue).filter(Boolean));
  const rawValues = Array.isArray(value) ? value : [value];
  const parsed = rawValues.flatMap((item) => {
    const normalized = normalizeValue(item);
    if (!normalized) return [];

    // 选项本身可能包含斜杠或逗号；完整命中现有选项时不能误拆。
    if (available.has(normalized)) return [normalized];
    return normalized.split(PERSONNEL_SEPARATOR).map(normalizeValue).filter(Boolean);
  });

  return [...new Set(parsed)];
}

export function mergeOptionsWithStored(configuredOptions = [], storedValue) {
  const configured = [...new Set((configuredOptions || []).map(normalizeValue).filter(Boolean))];
  const stored = parseStoredOptionValues(storedValue, configured);
  return [...configured, ...stored.filter((value) => !configured.includes(value))];
}

export function serializeOptionValues(values = []) {
  return [...new Set((values || []).map(normalizeValue).filter(Boolean))].join('、');
}
