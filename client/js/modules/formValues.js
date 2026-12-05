import { getStoredRoleValue, parseStoredOptionValues, mergeProjectRoleValues } from '../../../shared/personnel.mjs';
export { getStoredRoleValue, parseStoredOptionValues, mergeProjectRoleValues };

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
