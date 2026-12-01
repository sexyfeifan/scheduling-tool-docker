import { getStoredRoleValue, parseStoredOptionValues } from '../../../shared/personnel.mjs';
export { getStoredRoleValue, parseStoredOptionValues };
const STANDARD_ROLES = new Set(['location', 'director', 'photographer', 'production', 'rd', 'operational', 'audio', 'business']);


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

export function mergeOptionsWithStored(configuredOptions = [], storedValue) {
  const configured = [...new Set((configuredOptions || []).map(normalizeValue).filter(Boolean))];
  const stored = parseStoredOptionValues(storedValue, configured);
  return [...configured, ...stored.filter((value) => !configured.includes(value))];
}

export function serializeOptionValues(values = []) {
  return [...new Set((values || []).map(normalizeValue).filter(Boolean))].join('、');
}
