import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientDir = path.join(root, 'client');
const modulesDir = path.join(clientDir, 'js', 'modules');
const entry = path.join(clientDir, 'js', 'main.js');
const failures = [];
const visited = new Set();
const importPattern = /(?:import|export)\s+(?:[^'";]+?\s+from\s+)?['"]([^'"]+)['"]/g;

function relative(filePath) {
  return path.relative(root, filePath).split(path.sep).join('/');
}

function visitModule(filePath) {
  const normalized = path.resolve(filePath);
  if (visited.has(normalized)) return;
  if (!fs.existsSync(normalized)) {
    failures.push(`缺少模块: ${relative(normalized)}`);
    return;
  }
  visited.add(normalized);
  const source = fs.readFileSync(normalized, 'utf8');
  for (const match of source.matchAll(importPattern)) {
    if (!match[1].startsWith('.')) continue;
    visitModule(path.resolve(path.dirname(normalized), match[1]));
  }
}

visitModule(entry);
visitModule(path.join(clientDir, 'js', 'readonly.js'));

const moduleFiles = fs.readdirSync(modulesDir)
  .filter(name => name.endsWith('.js'))
  .map(name => path.join(modulesDir, name));
const orphanModules = moduleFiles.filter(filePath => !visited.has(path.resolve(filePath)));
if (orphanModules.length > 0) {
  failures.push(`存在未接入入口的模块: ${orphanModules.map(relative).join(', ')}`);
}

const indexHtml = fs.readFileSync(path.join(clientDir, 'index.html'), 'utf8');
const readonlyHtml = fs.readFileSync(path.join(clientDir, 'readonly.html'), 'utf8');
const readonlySource = fs.readFileSync(path.join(clientDir, 'js', 'readonly.js'), 'utf8');
const readonlyStyles = fs.readFileSync(path.join(clientDir, 'css', 'readonly.css'), 'utf8');
const entryStyles = fs.readFileSync(path.join(clientDir, 'css', 'style.css'), 'utf8');
const productStyles = fs.readFileSync(path.join(clientDir, 'css', 'product-ui.css'), 'utf8');
const layoutStyles = fs.readFileSync(path.join(clientDir, 'css', 'layout.css'), 'utf8');
const themeStyles = fs.readFileSync(path.join(clientDir, 'css', 'theme.css'), 'utf8');
const viewSwitcher = fs.readFileSync(path.join(modulesDir, 'viewSwitcher.js'), 'utf8');
const localAssets = [...indexHtml.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
  .map(match => match[1])
  .filter(value => !/^(?:https?:|data:|#)/.test(value));
for (const asset of localAssets) {
  const clean = asset.split(/[?#]/)[0];
  const target = path.join(clientDir, clean.replace(/^\//, ''));
  if (!fs.existsSync(target)) failures.push(`index.html 引用了不存在的资源: ${asset}`);
}

const readonlyAssets = [...readonlyHtml.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
  .map(match => match[1])
  .filter(value => !/^(?:https?:|data:|#)/.test(value));
for (const asset of readonlyAssets) {
  const clean = asset.split(/[?#]/)[0];
  const target = path.join(clientDir, clean.replace(/^\//, ''));
  if (!fs.existsSync(target)) failures.push(`readonly.html 引用了不存在的资源: ${asset}`);
}

const forbiddenReadonlyMarkers = [
  'id="add-project"',
  'id="admin-btn"',
  'id="paste-recognition"',
  'id="undo-action"',
  'id="webhook-btn"',
  'id="project-modal"',
  '/js/main.js'
];
for (const marker of forbiddenReadonlyMarkers) {
  if (readonlyHtml.includes(marker)) failures.push(`独立只读页面仍包含编辑入口: ${marker}`);
}
if (!readonlyHtml.includes('data-view="day"') || !readonlyHtml.includes('data-view="week"')
  || !readonlyHtml.includes('data-view="month"') || !readonlyHtml.includes('data-view="personnel"')) {
  failures.push('独立只读页面缺少日/周/月/人员视图入口');
}
if (!readonlySource.includes('/api/share/bootstrap') || !readonlySource.includes('/api/share/events')) {
  failures.push('独立只读页面未使用专用分享数据通道');
}
if (/method\s*:\s*['"](?:POST|PUT|PATCH|DELETE)/.test(readonlySource)) {
  failures.push('独立只读脚本包含写入请求');
}
if (!readonlyStyles.includes('repeat(var(--days), 140px)') || !readonlyStyles.includes('repeat(var(--days), 116px)')) {
  failures.push('只读人员排期未按桌面/移动端加宽日期列');
}
if (!readonlyStyles.includes('-webkit-line-clamp: 2')) {
  failures.push('只读人员排期长项目名未启用两行展示');
}
if (!readonlySource.includes('captureImagePages(target')) {
  failures.push('超宽只读视图导出未限制渲染倍率');
}

const requiredUiMarkers = [
  ['id="toolbar-more"', '更多工具菜单'],
  ['class="system-status-strip"', '系统状态条'],
  ['id="mobile-bar-more"', '移动端更多入口'],
  ['id="share-token-enabled-setting"', '分享令牌保护开关'],
  ['id="share-token-setting"', '分享令牌输入框'],
  ['id="save-edit-password"', '独立编辑密码保存按钮'],
  ['id="clear-edit-password"', '明确的编辑密码清除按钮']
];
for (const [marker, label] of requiredUiMarkers) {
  if (!indexHtml.includes(marker)) failures.push(`产品化 UI 缺少${label}`);
}
if (!indexHtml.includes('id="mobile-export-image"')) failures.push('移动端更多菜单缺少周视图导出');
if (!productStyles.includes('grid-template-columns: repeat(2, minmax(0, 1fr))')) {
  failures.push('桌面端更多工具未使用 2×2 面板布局');
}
if (!indexHtml.includes('class="modal-content project-modal-content"')
  || !indexHtml.includes('class="project-form-section"')) {
  failures.push('项目编辑弹窗未使用分区式信息结构');
}
if (!productStyles.includes('-webkit-line-clamp: 2')) {
  failures.push('编辑页项目卡片长标题未限制为两行');
}
if (!productStyles.includes('isolation: isolate')) failures.push('页头未建立独立层叠上下文');
if (!/<div class="header-primary-actions"[^>]*>[\s\S]*?id="admin-btn"/.test(indexHtml)) {
  failures.push('设置与管理入口未固定在顶部主要操作区');
}
if (!indexHtml.includes('id="api-readonly-badge"')) failures.push('页面缺少写入保护恢复入口');
if (!viewSwitcher.includes('BODY_VIEW_CLASSES')) failures.push('视图切换未同步页面级 view 状态');
if (!productStyles.includes('body.view-week .week-header')) failures.push('桌面周表头缺少按视图显隐约束');
if ([productStyles, layoutStyles, themeStyles].some(source => source.includes('🏝️'))) failures.push('页面样式仍包含椰子树装饰');
const mainSource = fs.readFileSync(entry, 'utf8');
const apiSource = fs.readFileSync(path.join(modulesDir, 'api.js'), 'utf8');
if (!apiSource.includes("errorPayload.message || errorPayload.error")) failures.push('API 错误未兼容后端 error 字段');
if (!apiSource.includes("request('/schedules/batch'")) failures.push('前端 API 未接入排期批量事务接口');
if (!apiSource.includes("request('/schedules/projects'")) failures.push('前端 API 未接入免密新增项目接口');
if (!mainSource.includes("action: 'move'")) failures.push('项目拖拽未使用批量移动操作');
if (!mainSource.includes('moveProjects: (payload) => apiClient.batchSchedules(payload)')) {
  failures.push('项目移动仍经过编辑密码确认包装');
}
if (!mainSource.includes("exportImageBtn.addEventListener('click', exportWeekViewAsImage)")) {
  failures.push('桌面端周视图导出未直接绑定免密图片导出');
}
if (!mainSource.includes('function isScheduleWriteLocked() {\n    return IS_READONLY;')) {
  failures.push('API 写入保护仍在前端锁定正常页面交互');
}
if (productStyles.includes('body.api-readonly .card-more')) failures.push('API 写入保护仍会隐藏卡片复制菜单');
if (!mainSource.includes("querySelectorAll('.card-more, .card-actions, .delete-btn, .copy-btn')")) {
  failures.push('图片导出未移除完整卡片操作菜单');
}
if (!mainSource.includes("saveAccessSettings({ clearEditPassword: true })")) {
  failures.push('编辑密码缺少明确清除操作');
}
if (!mainSource.includes("shareToken: form.tokenEnabled ? form.token : ''")) {
  failures.push('分享设置未显式保存公开/令牌保护模式');
}
if (!mainSource.includes("showToast('请输入新的编辑密码；留空不会修改当前密码'")) {
  failures.push('编辑密码留空仍可能被误认为清除操作');
}
if (!mainSource.includes('parseStoredOptionValues(valueStr, availableOptions)')
  || !mainSource.includes('mergeOptionsWithStored(options, value)')) {
  failures.push('项目编辑表单未保留多人字段或历史人员选项');
}
if (!mainSource.includes('renderProjectCardIcons(project)')
  || !mainSource.includes('await waitForCardIcons(tempContainer)')) {
  failures.push('编辑卡片或图片导出未接入平台/方向图标');
}
if (!readonlySource.includes('renderProjectCardIcons(project)')
  || !readonlySource.includes('await waitForCardIcons(target)')) {
  failures.push('只读卡片或图片导出未接入平台/方向图标');
}
if (!entryStyles.includes("@import url('schedule.css')")) {
  failures.push('主样式入口未加载卡片样式');
}
if (!fs.existsSync(path.join(clientDir, 'assets', 'card-icons', 'orientation-phone.png'))
  || !productStyles.includes('project-tags')) {
  failures.push('卡片图标资源或卡片标签布局缺失');
}
if (!entryStyles.includes("@import url('product-ui.css')")) {
  failures.push('主样式入口未加载 product-ui.css');
}

const ids = [...indexHtml.matchAll(/\sid=["']([^"']+)["']/g)].map(match => match[1]);
const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
if (duplicateIds.length > 0) failures.push(`index.html 存在重复 id: ${duplicateIds.join(', ')}`);

const serviceWorker = fs.readFileSync(path.join(clientDir, 'sw.js'), 'utf8');
const cacheBlock = serviceWorker.match(/const\s+STATIC_ASSETS\s*=\s*\[([\s\S]*?)\]/);
if (!cacheBlock) {
  failures.push('service worker 缺少 STATIC_ASSETS 清单');
} else {
  for (const match of cacheBlock[1].matchAll(/['"]([^'"]+)['"]/g)) {
    const asset = match[1];
    const clean = asset === '/' ? 'index.html' : asset.replace(/^\//, '');
    if (!fs.existsSync(path.join(asset.startsWith('/shared/') ? root : clientDir, clean))) {
      failures.push(`service worker 缓存了不存在的资源: ${asset}`);
    }
  }
}

if (failures.length > 0) {
  throw new Error(`前端结构检查失败:\n- ${failures.join('\n- ')}`);
}

console.log(`前端结构正常: ${visited.size - 1} 个入口依赖模块，${localAssets.length} 个页面资源`);
