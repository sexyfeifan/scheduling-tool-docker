const { getProjectPeople } = require('../../shared/personnel.mjs');
const { getTimeWindow } = require('../../shared/workflow.mjs');

function detectConflicts(schedules, settings, start, end) {
  const previous = new Date(Date.parse(`${start}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const people = new Map();
  for (const day of schedules.filter(day => day.date >= previous && day.date <= end)) {
    for (const project of day.projects) {
      if (project.status === '取消') continue;
      for (const person of getProjectPeople(project, settings)) {
        if (!people.has(person.name)) people.set(person.name, { roles: new Set(), events: new Map() });
        const entry = people.get(person.name); entry.roles.add(person.roleLabel);
        entry.events.set(project.id, { project, date: day.date, window: getTimeWindow(day.date, project) });
      }
    }
  }
  const result = [];
  for (const [name, person] of people) {
    const groups = new Map();
    const getGroup = date => {
      if (!groups.has(date)) groups.set(date, { events: new Map(), overlaps: [], overlapCount: 0 });
      return groups.get(date);
    };
    for (const event of person.events.values()) if (event.date >= start) getGroup(event.date).events.set(event.project.id, event);
    const known = [...person.events.values()].filter(event => event.window).sort((a, b) => a.window.start - b.window.start);
    for (let i = 0; i < known.length; i++) for (let j = i + 1; j < known.length; j++) {
      const a = known[i], b = known[j];
      if (b.window.start >= a.window.end) break;
      const date = new Date(Math.max(a.window.start, b.window.start)).toISOString().slice(0, 10);
      if (date < start || date > end) continue;
      const group = getGroup(date); group.events.set(a.project.id, a); group.events.set(b.project.id, b);
      group.overlapCount++;
      if (group.overlaps.length < 100) group.overlaps.push({ projectIds: [a.project.id, b.project.id], projects: [a.project.name, b.project.name] });
    }
    for (const [date, group] of groups) if (group.events.size > 1) {
      const projects = [...group.events.values()].map(event => event.project);
      result.push({ person: name, role: [...person.roles].join(' / '), date, count: projects.length,
        projects: projects.map(project => project.name), projectIds: projects.map(project => project.id),
        timeSlots: projects.map(project => project.startTime || '未设置'),
        kind: group.overlapCount ? 'overlap' : 'same-day', severity: group.overlapCount ? 'high' : 'low',
        message: group.overlapCount ? `已确认 ${group.overlapCount} 对时间重叠` : '同日多项目提醒，不代表时间重叠',
        overlapCount: group.overlapCount, overlaps: group.overlaps });
    }
  }
  return result.sort((a, b) => b.overlapCount - a.overlapCount || b.count - a.count);
}
module.exports = { detectConflicts };
