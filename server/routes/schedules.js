const express = require('express');
const { isDeepStrictEqual } = require('node:util');

const { generateId, isValidDateString, normalizeProject, normalizeProjects, sanitizeSettingsForClient } = require('../utils/normalize');
const { addHistoryRecord } = require('../utils/historyHelper');
const { maintainPersonnel } = require('../services/personnelMaintenance');

function createSchedulesRouter({ store, sendUpdateToClients, requireEditAccess }) {
  const router = express.Router();

  function conflict(res) {
    return res.status(409).json({ code: 'SCHEDULE_CONFLICT', message: '排期已被其他页面修改，请刷新数据后再操作；本次没有覆盖现有数据' });
  }

  // 编辑与改日期合并为一次事务，并校验打开表单时的项目快照。
  router.patch('/projects/:id', requireEditAccess, (req, res) => {
    const { sourceDate, date, project, expectedProject } = req.body || {};
    if (!isValidDateString(sourceDate) || !isValidDateString(date)
      || !project || typeof project !== 'object' || Array.isArray(project)
      || !expectedProject || typeof expectedProject !== 'object' || Array.isArray(expectedProject)) {
      return res.status(400).json({ message: '需要有效日期、项目内容及编辑前的项目快照' });
    }
    const updated = normalizeProject(project, { id: req.params.id, preserve: true });
    if (!updated.name) return res.status(400).json({ message: '项目名称不能为空' });
    const result = store.db.transaction(() => {
      const schedules = store.readSchedules();
      const beforeSchedules = Object.fromEntries(schedules.map(item => [item.date, [...item.projects]]));
      const source = schedules.find(item => item.date === sourceDate);
      const index = source ? source.projects.findIndex(item => item.id === req.params.id) : -1;
      if (index < 0 || !isDeepStrictEqual(source.projects[index], expectedProject)) return null;
      const target = schedules.find(item => item.date === date) || { id: generateId('schedule'), date, projects: [] };
      const sameDate = sourceDate === date;
      if (!sameDate && target.projects.length >= 500) return { full: true };
      if (sameDate) source.projects.splice(index, 1, updated);
      else {
        source.projects.splice(index, 1);
        target.projects.push(updated);
      }
      store.writeChangedScheduleDates(sameDate ? [source] : [source, target]);
      addHistoryRecord(store, req, 'schedule', '编辑项目', `编辑 ${updated.name}：${sourceDate} → ${date}`, '', date);
      const scheduleMap = Object.fromEntries(store.readSchedules().map(item => [item.date, item.projects]));
      return { schedules: scheduleMap, beforeSchedules };
    }).immediate();
    if (!result) return conflict(res);
    if (result.full) {
      return res.status(409).json({ message: '目标日期项目数量已达到上限（500）' });
    }
    sendUpdateToClients({ type: 'batch', action: 'edit', affected: 1 });
    res.json({ message: '项目已更新', project: updated, ...result });
  });

  // 撤销等涉及多日期的保存：先校验全部快照，再整体提交。
  router.post('/dates', requireEditAccess, (req, res) => {
    const changes = req.body && req.body.changes;
    if (!Array.isArray(changes) || !changes.length || changes.length > 366
      || changes.some(item => !item || !isValidDateString(item.date)
        || !Array.isArray(item.projects) || !Array.isArray(item.expectedProjects))
      || new Set(changes.map(item => item.date)).size !== changes.length) {
      return res.status(400).json({ message: '日期变更列表或排期快照无效' });
    }
    const schedules = store.db.transaction(() => {
      const all = store.readSchedules();
      const byDate = new Map(all.map(item => [item.date, item]));
      for (const { date, expectedProjects } of changes) {
        if (!isDeepStrictEqual(byDate.get(date)?.projects || [], expectedProjects)) return null;
      }
      const changedDates = new Set(changes.map(item => item.date));
      const usedIds = all.filter(item => !changedDates.has(item.date)).flatMap(item => item.projects.map(project => project.id));
      const updates = [];
      for (const change of changes) {
        const current = byDate.get(change.date);
        const projects = normalizeProjects(change.projects, { reservedIds: usedIds, preserve: true });
        usedIds.push(...projects.map(project => project.id));
        if (projects.length || current?.projects.length) {
          updates.push({ id: current?.id || generateId('schedule'), date: change.date, projects });
        }
      }
      store.writeChangedScheduleDates(updates);
      addHistoryRecord(store, req, 'schedule', '保存多日排期', `保存 ${changes.length} 个日期的排期`);
      return Object.fromEntries(store.readSchedules().map(item => [item.date, item.projects]));
    }).immediate();
    if (!schedules) return conflict(res);
    sendUpdateToClients({ type: 'batch', action: 'saveDates', affected: changes.length });
    res.json({ message: '保存成功', schedules });
  });

  router.post('/personnel', requireEditAccess, (req, res, next) => {
    try {
      const result = maintainPersonnel(store, req.body, req);
      if (result.affectedProjects || result.optionsChanged) sendUpdateToClients({ type: 'batch', action: 'personnel', affected: result.affectedProjects });
      if (result.optionsChanged) sendUpdateToClients({ type: 'settingsUpdate', settings: sanitizeSettingsForClient(store.readSettings()) });
      res.json(result);
    } catch (error) {
      if (error.status === 400) return res.status(400).json({ message: error.message });
      next(error);
    }
  });

  router.get('/', (req, res) => {
    const { startDate, endDate } = req.query;
    if ((startDate && !isValidDateString(startDate)) || (endDate && !isValidDateString(endDate))) {
      return res.status(400).json({ message: '日期格式无效' });
    }

    const filtered = store.readSchedules({ startDate, endDate });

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
    res.json({ message: '项目创建成功', date, project: createdProject, projects, beforeProjects: currentProjects });
  });

  router.post('/', requireEditAccess, (req, res) => {
    const { date, projects } = req.body || {};
    if (!isValidDateString(date)) {
      return res.status(400).json({ message: '日期格式无效' });
    }

    const existing = store.readScheduleByDate(date);
    if (Array.isArray(projects) && projects.length > Math.max(500, existing?.projects.length || 0)) {
      return res.status(409).json({ message: '当天项目数量已达到上限（500），历史超限数据仍完整保留' });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'expectedProjects')) {
      if (!Array.isArray(req.body.expectedProjects)) return res.status(400).json({ message: '排期快照必须为数组' });
      if (!isDeepStrictEqual(existing ? existing.projects : [], req.body.expectedProjects)) return conflict(res);
    }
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

    if (normalizedProjects.length) store.writeScheduleDate(date, existing ? existing.id : generateId('schedule'), normalizedProjects);
    else store.deleteScheduleDate(date);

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
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'expectedProjects')) {
      if (!Array.isArray(req.body.expectedProjects)) return res.status(400).json({ message: '排期快照必须为数组' });
      if (!isDeepStrictEqual(existing ? existing.projects : [], req.body.expectedProjects)) return conflict(res);
    }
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
