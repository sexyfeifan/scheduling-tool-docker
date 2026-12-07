import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import appModule from '../app.js';
import webhookModule from '../services/webhookService.js';

const password = 'isolated-integration-test';
const date = '2026-12-07';
let root, runtime, appServer, receiver;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'scheduling-integrations-'));
  runtime = appModule.createApp({
    dataDir: path.join(root, 'data'), backupDir: path.join(root, 'backups'),
    backupPassword: password, backupReplicaDir: ''
  });
  await runtime.store.ensureBootstrapFiles();
  appServer = await listen(runtime.app);
});
afterEach(async () => {
  await Promise.all([appServer, receiver].filter(Boolean).map(server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })));
  appServer = undefined;
  receiver = undefined;
  runtime?.stop();
  await rm(root, { recursive: true, force: true });
});

async function listen(handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function startReceiver(handler) {
  receiver = await listen((req, res) => {
    req.resume();
    res.setHeader('Connection', 'close');
    handler(req, res);
  });
  return `http://127.0.0.1:${receiver.address().port}/test-credential`;
}

function configureWebhook(platform, url) {
  runtime.store.writeSettings({ ...runtime.store.readSettings(), webhook: { enabled: true, platform, url } });
}

it.each([
  ['dingtalk', { errcode: 310000 }],
  ['wecom', { errcode: 93000 }],
  ['feishu', { code: 19001, StatusCode: 0 }],
  ['feishu', { StatusCode: 1 }]
])('reports a %s business rejection on test, daily and weekly endpoints', async (platform, receipt) => {
  const url = await startReceiver((_req, res) => res.end(JSON.stringify({ ...receipt, errmsg: 'private ' + url })));
  configureWebhook(platform, url);
  runtime.store.writeSchedules([{ date, projects: [{ id: 'project', name: '测试项目' }] }]);
  for (const [endpoint, body] of [
    ['test', {}], ['push/daily', { date }], ['push/weekly', { startDate: date, endDate: date }]
  ]) {
    const reply = await request(appServer).post('/api/webhook/' + endpoint)
      .set('x-admin-password', password).send(body).expect(502);
    expect(reply.body).toMatchObject({ statusCode: 200, providerCode: Object.values(receipt)[0] });
    expect(reply.body.message).toContain('拒绝接收');
    expect(reply.text).not.toContain('test-credential');
    expect(reply.body).not.toHaveProperty('body');
  }
});

it.each([
  ['dingtalk', { errcode: 0 }],
  ['feishu', { code: 0 }],
  ['feishu', { StatusCode: 0 }],
  ['wecom', { errcode: 0 }],
  ['custom', undefined]
])('recognizes a successful %s delivery', async (platform, receipt) => {
  const url = await startReceiver((_req, res) => {
    if (!receipt) res.writeHead(204);
    res.end(JSON.stringify(receipt));
  });
  configureWebhook(platform, url);
  await request(appServer).post('/api/webhook/test').set('x-admin-password', password).expect(200);
});

it('reports malformed and oversized receipts, HTTP failures, timeouts and invalid dates', async () => {
  let reply = res => res.end('{}');
  const url = await startReceiver((_req, res) => reply(res));
  configureWebhook('wecom', url);
  const post = () => request(appServer).post('/api/webhook/test').set('x-admin-password', password).expect(502);
  expect((await post()).body.message).toContain('有效的推送回执');
  reply = res => res.end(JSON.stringify({ errcode: 0, large: 'a'.repeat(70000) }));
  expect((await post()).body.message).toContain('有效的推送回执');
  reply = res => res.writeHead(503).end('private response');
  expect((await post()).body.message).toContain('HTTP 503');
  reply = res => res.writeHead(200).flushHeaders();
  const timeout = await webhookModule.createWebhookService({ timeoutMs: 50 }).testWebhook(url, 'wecom');
  expect(timeout).toMatchObject({ success: false, message: 'Webhook 等待响应超时' });
  await request(appServer).post('/api/webhook/push/weekly').set('x-admin-password', password)
    .send({ startDate: date, endDate: '2026-12-01' }).expect(400);
});

it('exports custom roles and folded UTF-8 text with valid calendar escapes and cross-midnight times', async () => {
  const title = '跨夜实景制作，长名称🎬'.repeat(10) + ',第二场';
  runtime.store.writeSettings({
    ...runtime.store.readSettings(),
    roleCategories: [{ key: 'gaffer', label: '主灯光', optionsKey: 'customGaffer' }],
    customRoleOptions: { gaffer: ['灯光,甲'] }
  });
  runtime.store.writeSchedules([{ date, projects: [{
    id: 'calendar-demo', name: title, director: '导演甲、导演乙', customFields: { gaffer: '灯光,甲' },
    startTime: '23:15', endTime: '1:30', location: 'A棚;第一层\r\n下一行', status: '已确认'
  }] }]);
  const res = await request(appServer).get('/api/calendar').query({ start: date, end: date }).expect(200);
  const unfolded = res.text.replace(/\r\n[ \t]/g, '');
  const properties = Object.fromEntries(unfolded.split('\r\n').filter(line => line.includes(':'))
    .map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  const decoded = value => value.replace(/\\([nN,;\\])/g, (_all, code) => /^[nN]$/.test(code) ? '\n' : code);
  expect(properties).toMatchObject({ DTSTART: '20261207T231500', DTEND: '20261208T013000', STATUS: 'CONFIRMED', UID: 'calendar-demo@scheduling-tool' });
  expect(properties.DTSTAMP).toMatch(/^\d{8}T\d{6}Z$/);
  expect(res.text.endsWith('\r\n')).toBe(true);
  expect(res.text.split('\r\n').every(line => Buffer.byteLength(line) <= 75)).toBe(true);
  expect(res.text).toContain('\r\n ');
  expect(decoded(properties.SUMMARY)).toBe(title + '（-）');
  expect(decoded(properties.LOCATION)).toBe('A棚;第一层\n下一行');
  expect(decoded(properties.DESCRIPTION).split('\n')).toEqual(['主灯光：灯光,甲', '导演：导演甲、导演乙', '状态：已确认']);
});
