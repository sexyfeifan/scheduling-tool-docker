const express = require('express');
const { getProjectPeople, getRoleDefinitions } = require('../../shared/personnel.mjs');
const { APP_VERSION } = require('../config');

// Historical settings may contain a custom role whose key collides with a project field.
const nonPersonnelKeys = new Set([
  'id', 'name', 'type', 'status', 'startTime', 'endTime', 'location', 'platforms', 'orientations',
  'workflow', 'customFields', 'legacyFields', 'isAdvertiser', 'advertiserNo', 'laodao',
  'constructor', 'prototype', '__proto__'
]);

function aiPersonnelSettings(settings) {
  const roleCategories = getRoleDefinitions(settings).filter(role => !nonPersonnelKeys.has(role.key));
  const customRoleOptions = Object.fromEntries(roleCategories.map(role => {
    const options = settings.customRoleOptions?.[role.key] || settings[role.optionsKey];
    return [role.key, Array.isArray(options) ? options : []];
  }));
  return { roleCategories, customRoleOptions };
}

function aiProject(project, settings) {
  const text = value => typeof value === 'string' ? value : '';
  const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
  return {
    id: text(project.id),
    name: text(project.name),
    type: text(project.type),
    status: text(project.status),
    startTime: text(project.startTime),
    location: text(project.location),
    platforms: strings(project.platforms),
    orientations: strings(project.orientations),
    people: getProjectPeople(project, settings).map(person => ({ role: person.roleLabel, name: person.name }))
  };
}

function createAiRouter({ store }) {
  const router = express.Router();

  router.get('/schedule', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const peopleSettings = aiPersonnelSettings(store.readSettings());
    const schedules = {};
    for (const day of store.readSchedules()) {
      const projects = Array.isArray(day.projects) ? day.projects : [];
      schedules[day.date] = projects
        .filter(project => project && typeof project === 'object' && !Array.isArray(project))
        .map(project => aiProject(project, peopleSettings));
    }
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="scheduling-readonly.json"');
    }
    res.json({ version: APP_VERSION, generatedAt: new Date().toISOString(), timeZone: 'Asia/Shanghai', schedules });
  });

  router.all('/schedule', (req, res) => {
    res.set('Allow', 'GET, HEAD').status(405).json({ message: 'AI 排期接口仅读取数据', code: 'AI_READ_ONLY' });
  });
  return router;
}

module.exports = { createAiRouter };
