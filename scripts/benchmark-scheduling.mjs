import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const require = createRequire(new URL('../server/package.json', import.meta.url));
process.env.LOG_LEVEL = 'silent';
const { createApp } = require('./app');
const { chromium } = require('@playwright/test');
const { APP_VERSION } = require('./config');

const root = await mkdtemp(path.join(os.tmpdir(), 'scheduling-benchmark-'));
const runtime = createApp({
  dataDir: path.join(root, 'data'),
  backupDir: path.join(root, 'backups'),
  backupPassword: 'isolated-benchmark-password',
  backupReplicaDir: '', workspacePassword: ''
});
let httpServer, browser;

const dateKey = offset => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
};
const dateCount = 260;
const sample = Array.from({ length: dateCount }, (_value, index) => {
  const date = dateKey(index);
  const projects = Array.from({ length: index < 250 ? 2 : 1 }, (_project, slot) => ({
    id: `bench_${index}_${slot}`, name: `全景性能基线 ${index}-${slot}`, type: '视频',
    startTime: '9:15', endTime: '11:45', director: '导演甲、导演乙',
    platforms: ['微博', 'B站'], orientations: ['横屏'],
    workflow: { owner: '负责人', dueDate: date, nodes: [
      { id: 'cut', title: '剪辑', status: 'doing', dueDate: date },
      { id: 'review', title: '审核', status: 'todo', dueDate: date }
    ] }
  }));
  return { id: `bench_${index}`, date, projects };
});

try {
  await runtime.store.ensureBootstrapFiles();
  runtime.store.writeSchedules(sample);
  runtime.store.writeSettings({ ...runtime.store.readSettings(), access: { shareEnabled: true, sharePath: 'canbox' } });
  httpServer = runtime.app.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  const base = `http://127.0.0.1:${httpServer.address().port}`;
  const editSamples = [], moveSamples = [];
  let project = runtime.store.readScheduleByDate(sample[0].date).projects[0];
  let sourceDate = sample[0].date;
  for (let iteration = 0; iteration <= 10; iteration++) {
    const edit = await timeRequest(base, `/api/schedules/projects/${project.id}`, 'PATCH', {
      sourceDate, date: sourceDate, expectedProject: project, project: { ...project, name: '性能编辑 ' + iteration }
    });
    assert.equal(edit.value.project.name, '性能编辑 ' + iteration);
    project = edit.value.project;
    if (iteration) editSamples.push(edit.measurement);
    const targetDate = sample[iteration + 1].date;
    const move = await timeRequest(base, '/api/schedules/batch', 'POST', {
      action: 'move', projectIds: [project.id], params: { expectedSourceDate: sourceDate, targetDate }
    });
    assert.equal(move.value.affected, 1);
    if (iteration) moveSamples.push(move.measurement);
    sourceDate = targetDate;
  }

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  await page.goto(base + '/canbox');
  await page.getByRole('button', { name: '全景', exact: true }).click();
  const timeline = page.locator('.ro-panorama');
  await timeline.waitFor();
  const timelineDateColumns = await timeline.locator('.header .ro-panorama-cell').count();
  const renderedProjects = await timeline.locator('.ro-panorama-title').count();
  const start = performance.now();
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const images = page.getByRole('dialog').locator('img');
  await images.first().waitFor({ timeout: 45_000 });
  const photos = await images.evaluateAll(async elements => {
    await Promise.all(elements.map(image => image.decode()));
    return elements.map(image => ({
      width: image.naturalWidth, height: image.naturalHeight, bytes: atob(image.src.split(',')[1]).length
    }));
  });
  const panoramaExport = {
    elapsedMs: +(performance.now() - start).toFixed(1),
    renderedProjects, timelineDateColumns, pages: photos.length,
    pngBytes: photos.reduce((sum, page) => sum + page.bytes, 0),
    largestTileRgbaBytes: Math.max(...photos.map(photo => photo.width * photo.height * 4))
  };
  assert.equal(runtime.store.createSnapshot().schedules.flatMap(day => day.projects).length, 510);
  console.log(JSON.stringify({
    version: APP_VERSION, environment: { os: process.platform, arch: process.arch, node: process.version },
    fixture: { dates: dateCount, projects: 510, measuredOperationsPerAction: 10 },
    edit: summarize(editSamples), move: summarize(moveSamples), panoramaExport
  }, null, 2));
} finally {
  if (browser) await browser.close();
  if (httpServer) {
    runtime.closeEventStreams();
    httpServer.closeAllConnections();
    await new Promise(resolve => httpServer.close(resolve));
  }
  runtime.stop();
  await rm(root, { recursive: true, force: true });
}

async function timeRequest(base, url, method, data) {
  const body = JSON.stringify(data);
  const start = performance.now();
  const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body });
  const text = await response.text();
  const elapsedMs = performance.now() - start;
  assert.equal(response.status, 200, text);
  return { measurement: { elapsedMs, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) }, value: JSON.parse(text) };
}

function summarize(samples) {
  const times = samples.map(sample => sample.elapsedMs).sort((a, b) => a - b);
  const median = (times[4] + times[5]) / 2;
  return {
    medianMs: +median.toFixed(2), maxMs: +times.at(-1).toFixed(2),
    maxRequestBytes: Math.max(...samples.map(sample => sample.requestBytes)),
    maxResponseBytes: Math.max(...samples.map(sample => sample.responseBytes))
  };
}
