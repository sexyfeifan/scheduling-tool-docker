const express = require('express');

const { generateId, isValidDateString, normalizeProjects } = require('../utils/normalize');
const { addHistoryRecord } = require('../utils/historyHelper');

function createSchedulesRouter({ store, sendUpdateToClients, requireEditAccess }) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const { startDate, endDate } = req.query;
    if ((startDate && !isValidDateString(startDate)) || (endDate && !isValidDateString(endDate))) {
      return res.status(400).json({ message: '日期格式无效' });
    }

    const schedules = store.readSchedules();
    const filtered = (startDate && endDate)
      ? schedules.filter((s) => s.date >= startDate && s.date <= endDate)
      : schedules;

    const payload = {};
    filtered.forEach((s) => { payload[s.date] = s.projects; });
    res.json(payload);
  });

  // 新增项目是日常高频操作，不要求编辑密码；API 只读模式仍由全局守卫统一拦截。
  // 使用独立的追加接口，避免为了新增一个项目而覆盖整天的排期数据。
  router.post('/projects', (req, res) => {
    const { date, project } = req.body || {};
    if (!isValidDateString(date)) {
      return res.status(400).json({ message: '日期格式无效' });
    }
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      return res.status(400).json({ message: 'project 必须是对象' });
    }

    const existing = store.readScheduleByDate(date);
    const currentProjects = existing ? existing.projects : [];
    if (currentProjects.length >= 500) {
      return res.status(409).json({ message: '当天项目数量已达到上限（500）' });
    }

    const reservedIds = store.readSchedules()
      .flatMap((schedule) => schedule.projects.map((item) => item.id).filter(Boolean));
    const normalized = normalizeProjects([{
      ...project,
      id: generateId('project')
    }], { reservedIds });
    if (!normalized || normalized.length !== 1) {
      return res.status(400).json({ message: '项目名称不能为空' });
    }

    const createdProject = normalized[0];
    const projects = [...currentProjects, createdProject];
    store.writeScheduleDate(date, existing ? existing.id : generateId('schedule'), projects);

    const detail = `新增 ${date} 项目：${createdProject.name}`;
    addHistoryRecord(store, req, 'schedule', '新增项目', detail, detail, date);
    sendUpdateToClients({ type: 'scheduleUpdate', date, projects });
    res.json({ message: '项目创建成功', date, project: createdProject, projects });
  });

  router.post('/', requireEditAccess, (req, res) => {
    const { date, projects } = req.body || {};
    if (!isValidDateString(date)) {
      return res.status(400).json({ message: '日期格式无效' });
    }

    const existing = store.readScheduleByDate(date);
    const reservedIds = store.readSchedules()
      .filter((schedule) => schedule.date !== date)
      .flatMap((schedule) => schedule.projects.map((project) => project.id).filter(Boolean));
    const normalizedProjects = normalizeProjects(projects, {
      existingProjects: existing ? existing.projects : [],
      reservedIds
    });
    if (!normalizedProjects) {
      return res.status(400).json({ message: 'projects 必须是数组' });
    }

    const before = existing ? existing.projects : null;

    store.writeScheduleDate(date, existing ? existing.id : generateId('schedule'), normalizedProjects);

    const detail = buildSaveDetail(date, before, normalizedProjects);
    addHistoryRecord(store, req, 'schedule', '保存排期', detail, detail, date);

    sendUpdateToClients({ type: 'scheduleUpdate', date, projects: normalizedProjects });
    res.json({ message: '保存成功', date, projects: normalizedProjects });
  });

  router.delete('/:date', requireEditAccess, (req, res) => {
    const { date } = req.params;
    if (!isValidDateString(date)) {
      return res.status(400).json({ message: '日期格式无效' });
    }

    const existing = store.readScheduleByDate(date);
    if (!existing) {
      return res.status(404).json({ message: '未找到指定日期的排期数据' });
    }

    store.deleteScheduleDate(date);

    const names = (existing.projects || []).map(p => p.name).filter(Boolean).join(', ');
    const deleteDetail = `删除 ${date} 的排期（${(existing.projects || []).length}个项目: ${names || '无'}）`;
    addHistoryRecord(store, req, 'schedule', '删除排期', deleteDetail, deleteDetail, date);

    sendUpdateToClients({ type: 'scheduleDelete', date });
    res.json({ message: '删除成功' });
  });

  return router;
}

function buildSaveDetail(date, before, after) {
  const beforeMap = new Map((before || []).map((project, index) => [project.id || `legacy:${index}:${project.name}`, project]));
  const afterMap = new Map((after || []).map((project, index) => [project.id || `legacy:${index}:${project.name}`, project]));

  const added = [...afterMap].filter(([id]) => !beforeMap.has(id)).map(([, project]) => project.name);
  const removed = [...beforeMap].filter(([id]) => !afterMap.has(id)).map(([, project]) => project.name);
  const kept = [...afterMap.keys()].filter((id) => beforeMap.has(id));

  const parts = [];
  if (added.length > 0) parts.push(`新增: ${added.join(', ')}`);
  if (removed.length > 0) parts.push(`删除: ${removed.join(', ')}`);

  // 对保留的项目，检查字段变更
  const fields = ['name', 'startTime', 'location', 'type', 'director', 'photographer', 'production', 'operational', 'rd', 'audio', 'business', 'status'];
  const fieldLabels = { name: '名称', startTime: '时间', location: '地点', type: '类型', director: '导演', photographer: '摄影', production: '制片', operational: '运营', rd: '研发', audio: '录音', business: '商务', status: '状态' };
  kept.forEach(id => {
    const oldP = beforeMap.get(id);
    const newP = afterMap.get(id);
    if (!oldP || !newP) return;
    const changes = [];
    fields.forEach(f => {
      const oldVal = oldP[f] || '';
      const newVal = newP[f] || '';
      if (oldVal !== newVal) {
        changes.push(`${fieldLabels[f] || f}: ${oldVal || '空'}→${newVal || '空'}`);
      }
    });
    if (changes.length > 0) {
      parts.push(`${newP.name}: ${changes.join(', ')}`);
    }
  });

  if (!before) return `新建 ${date} 排期（${after.length}个项目: ${after.map(p => p.name).filter(Boolean).join(', ')}）`;
  if (parts.length === 0) return `更新 ${date} 排期（${after.length}个项目，无实质变更）`;
  return `${date} ${parts.join(' | ')}`;
}

module.exports = { createSchedulesRouter };
