const {
  getRoleDefinitions,
  getStoredRoleValue,
  parseStoredOptionValues,
  mergeProjectRoleValues,
} = require('../../shared/personnel.mjs');
const { addHistoryRecord } = require('../utils/historyHelper');

const RESERVED_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'id',
  'name',
  'type',
  'status',
  'workflow',
  'customFields',
  'legacyFields',
  'platforms',
  'orientations',
  'startTime',
  'endTime',
  'laodao',
  'isAdvertiser',
  'advertiserNo',
]);
function invalid() {
  const error = new Error('请提供有效的人员、职能及改名或交接操作');
  error.status = 400;
  throw error;
}

function maintainPersonnel(store, input, req) {
  const { action, source, target } = input || {};
  if (
    !['rename', 'transfer'].includes(action) ||
    !source ||
    !target ||
    [source.name, target.name].some((value) => typeof value !== 'string' || !value.trim() || value.trim().length > 120)
  )
    invalid();
  const from = source.name.trim(),
    to = target.name.trim();
  return store.db
    .transaction(() => {
      const settings = store.readSettings();
      const roles = getRoleDefinitions(settings);
      const isRole = (key) =>
        typeof key === 'string' && !RESERVED_KEYS.has(key) && roles.some((role) => role.key === key);
      if (
        (source.roleKey != null && !isRole(source.roleKey)) ||
        (action === 'transfer' && (!isRole(source.roleKey) || !isRole(target.roleKey))) ||
        (from === to && (action === 'rename' || source.roleKey === target.roleKey))
      )
        invalid();
      const sourceRoles =
        source.roleKey == null
          ? roles.filter((role) => !RESERVED_KEYS.has(role.key))
          : roles.filter((role) => role.key === source.roleKey);
      const options = (role) => {
        const custom = settings.customRoleOptions?.[role.key] || [];
        return custom.length ? custom : settings[role.optionsKey] || [];
      };
      let affectedProjects = 0,
        affectedFields = 0,
        optionsChanged = false;
      const schedules = store.readSchedules();
      for (const day of schedules)
        day.projects = day.projects.map((original) => {
          let project = original,
            changed = false;
          for (const role of sourceRoles) {
            const names = parseStoredOptionValues(getStoredRoleValue(project, role.key), options(role));
            if (!names.includes(from)) continue;
            const sameRole = action === 'rename' || role.key === target.roleKey;
            const values = {
              [role.key]: [
                ...new Set(
                  sameRole ? names.map((name) => (name === from ? to : name)) : names.filter((name) => name !== from)
                ),
              ].join('、'),
            };
            if (!sameRole) {
              const targetRole = roles.find((item) => item.key === target.roleKey);
              values[targetRole.key] = [
                ...new Set([
                  ...parseStoredOptionValues(getStoredRoleValue(project, targetRole.key), options(targetRole)),
                  to,
                ]),
              ].join('、');
            }
            project = mergeProjectRoleValues(project, values);
            changed = true;
            affectedFields++;
          }
          if (changed) affectedProjects++;
          return project;
        });
      if (action === 'rename')
        for (const role of sourceRoles) {
          const lists = [settings[role.optionsKey], settings.customRoleOptions?.[role.key]].filter(Array.isArray);
          for (const list of lists)
            for (let index = 0; index < list.length; index++)
              if (list[index] === from) {
                list[index] = to;
                optionsChanged = true;
              }
        }
      // No date batching or partial commits: the operation reads current data and
      // updates schedules, settings and its audit record in one SQLite transaction.
      if (affectedProjects) store.writeSchedules(schedules);
      if (optionsChanged) store.writeSettings(settings);
      if (affectedProjects || optionsChanged)
        addHistoryRecord(
          store,
          req,
          'schedule',
          action === 'rename' ? '人员改名' : '人员交接',
          `${from} → ${to}，影响 ${affectedProjects} 个项目、${affectedFields} 个人员字段`
        );
      return {
        affectedProjects,
        affectedFields,
        optionsChanged,
        schedules: Object.fromEntries(store.readSchedules().map((day) => [day.date, day.projects])),
      };
    })
    .immediate();
}

module.exports = { maintainPersonnel };
