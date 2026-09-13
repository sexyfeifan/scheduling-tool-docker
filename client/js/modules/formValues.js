const PERSONNEL_SEPARATOR = /[、,，;；/|]+/;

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
