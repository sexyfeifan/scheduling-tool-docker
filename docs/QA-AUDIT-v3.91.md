# v3.91 界面精修与质量审计（2026-12-23）

参考：

- [chris-skills · de-ai-ui](https://github.com/tinydesign-wq/chris-skills)：统一间距 → 视觉降噪 → 图标图表 → 字体文案。
- [LeiBox · AI 接入](https://leibox.pantoria.cn/docs/mcp)：120 个组件的实时索引与源码包检索。

审计使用本地预览实例（生产数据的本地副本，未写生产），桌面 1440、1024、768 与手机 390、320 宽度；Playwright 截图、控制台、axe-core 4.10.2 扫描。未改动生产环境。

## 第一轮：UI 精修与 debug 修复

| 级别 | 问题 | 处理 |
| --- | --- | --- |
| 高 | CSP 的 `font-src` 缺少 `https://gstatic.loli.net`。`fonts.loli.net` 的 CSS 把字体文件放在该域名，浏览器把所有中英文字体请求全部拦截；一次普通页面加载产生数千条 CSP 报错，中文回退字体被丢弃。 | 先补上域名；**第二轮改为本地自托管后，外部字体域名已全部从 CSP 收回**。 |
| 中 | Google Fonts 的 `<link rel="stylesheet">` 阻塞首屏渲染；国内网络不可达时会一直等 CSS 超时。 | 先改非阻塞；**第二轮已删除所有外部字体请求**。 |
| 中 | WCAG AA 色彩对比度：axe 在周视图报 93 个节点，/canbox 36 个节点；移动端 25 个节点。主要是薄荷底白字（2.1:1）、类型标签白字、卡片小字与状态标签。 | 新增 `client/css/polish.css`（最后加载）将薄荷底文字改深墨色，调整次要文字与状态标签色；类型色在 JS 中按对比度自动压暗（`ensureTextContrast`），原色仍用于圆点/描边；只读看板的类型时间标签留 5:1 余量。 |
| 中 | `#project-template-select` 无无障碍名称（axe critical）；`#personnel-scheduled-only` 只有 `<label>` 包裹不被识别；`#personnel-view-table` 是可滚动区域但不可聚焦。 | 补 `aria-label`、`role="region"`、`tabindex="0"`。 |
| 低 | 顶部四色彩虹装饰条、页面大量残留的装饰性 emoji、数字未等宽。 | 装饰条收敛为单一主色细线；按钮 / 菜单 / 通知文案中的 emoji 改文字或已有线性 SVG 图标（**`🈚️` 空状态按要求保留**）；`font-variant-numeric: tabular-nums` 全站生效；热力图前三名由奖牌 emoji 改为数字徽记。 |
| 低 | `npm audit` 报 1 个 moderate：`semver@7.8.5`（GHSA-rfgr-cjwv-66j6，better-sqlite3 的安装期依赖）。CI 的 `npm audit --audit-level=low` 会因此失败。 | `npm audit fix` 将 `server/package-lock.json` 的 semver 升到 7.8.6，`npm audit --omit=dev` 为 0。 |

## 第二轮：按反馈实施建议 1、3

### 1. 卡片嵌套可交互控件（nested-interactive）

原问题是 `.project-card` 本身 `role="button"` + `tabindex="0"`，内部又放了 `details/summary`
与复制/删除按钮（桌面 11 个节点、移动 2 个节点）。现在：

- 卡片外层不再是 `role="button"`，也不再是可聚焦的假按钮，只是普通容器。
- 在卡片内容最前面加入 `button.project-card-open`（1px 透明、`aria-label` 沿用
  「项目名，日期，开始时间，打开详情」）。
- 该按钮 `position:absolute; inset:0; pointer-events:none; opacity:0`：
  - 键盘 Tab 先到它，原生 Enter / Space 触发 click，再冒泡到卡片现有 click 处理；
  - 不遮挡卡片内的拖拽、`•••` 菜单、复制与删除按钮（它们仍是卡片的兄弟节点）；
  - 聚焦时用 `.project-card:has(.project-card-open:focus-visible)` 给整张卡描边。
- 写保护（writeLocked）状态下不渲染该按钮。
- 图片导出清理时同时移除 `.project-card-open`。
- 浏览器测试更新了键盘用例，并新增结构回归：卡片无 role，打开按钮有可访问名称，
  按钮内部没有嵌套的交互元素，聚焦后 Enter 可打开表单。

修复后 axe 在 周 / 日 / 月 / 人员视图及项目弹窗均为 **0 违规**。

### 2. 字体自托管

| 文件 | 说明 |
| --- | --- |
| `client/assets/fonts/nunito-latin-var.woff2` | Nunito 可变字重 200–1000，拉丁子集，45,672 B |
| `client/assets/fonts/noto-sans-sc-gb2312-var.woff2` | Noto Sans SC 可变字重 100–900，GB2312 + 界面/当前排期用字，1,970,324 B |
| `client/assets/fonts/OFL-Nunito.txt` / `OFL-NotoSansSC.txt` | SIL Open Font License 1.1 原文 |
| `client/css/fonts.css` | 两条 `@font-face`（`font-display: swap`，可变字重） |

- `client/index.html` 删掉 4 条 preconnect 和 2 条 Google Fonts / fonts.loli.net 样式表，
  改为本地 `css/fonts.css`。
- `server/app.js` CSP 的 `style-src` 只留 `'self' 'unsafe-inline'`，`font-src` 只留
  `'self' data:`；不再放行任何外部字体域。
- `client/sw.js` 预缓存 `fonts.css` 与两个 woff2 文件。
- 子集外的生僻字按原有 `font-family` 栈自动回落到系统字体（PingFang SC / Microsoft YaHei 等）。
- 新增 `server/test/self-hosted-fonts.test.mjs`：断言页面/字体 CSS 不含外部字体域名、
  文件存在且为 wOF2、CSP 只允许同源字体。
- 预览实测：字体请求全部为 `/assets/fonts/*`，`document.fonts.check` 对 Nunito 与
  Noto Sans SC 均为 true，控制台错误 0 条；外部字体请求 0 条。

## 修复前后

| 检查 | 初始 | 最终 |
| --- | --- | --- |
| `vitest` | 179 passed | **184 passed**（21 文件；新增对比度 3 + 字体 2 项） |
| Playwright 浏览器回归 | 57 passed，1 skipped | **62 passed，2 skipped**（新增卡片结构、拖拽浮层、列宽拖动回归） |
| ESLint | 0 errors，63 warnings | 0 errors，63 warnings（未扩大） |
| `npm audit --omit=dev` | 1 moderate | **0** |
| axe 对比度节点（周视图 1440 / `/canbox` 1440） | 93 / 36 | **0 / 0** |
| axe 对比度节点（月 / 人员视图 / 项目弹窗） | 1 / 55 / 14 | **0 / 0 / 0** |
| axe `nested-interactive`（周 / 日 / 人员 / 项目弹窗） | 11 / 2 / 0 / 11 节点 | **0 / 0 / 0 / 0** |
| 浏览器控制台错误 | 上千条字体 CSP 报错 | **0** |
| 外部字体请求 | Google Fonts / fonts.loli.net | **0** |
| 1440 / 1024 / 768 / 390 横向溢出 | 无 | 无 |

## 未做 / 保留

1. **生产访问控制**：按你的要求，这一轮不改。保持现有行为——进入网页后可直接控制，
   设置页的管理员登录保持原样（更隐蔽的操作才需要）。
2. **320px 宽度**：日期选择器 7 张日期卡在横滚容器内，页面本身无横向溢出
   （`scrollWidth === innerWidth`）；属于既定交互，未改。
3. **字体覆盖范围**：自托管 Noto Sans SC 子集覆盖 GB2312 常用字与当前界面/排期用字；
   若未来出现子集外的生僻字，会自动回落到系统字体。需要时可以重新生成子集。

## 第三轮（v3.92）：velocity-drag 与 elastic-panel-resize

- **周视图拖拽浮层**：在现有 HTML5 drag & drop 外增加跟随指针的 `.drag-ghost`，
  按速度轻微旋转/缩放，并在浮层底部显示目标日期；`prefers-reduced-motion` 下不启用。
  保存、冲突校验与触屏长按路径不变。桌面回归测试覆盖 ghost 出现、目标日期提示与拖拽结束清理。
- **人员列宽拖动**：人员视图姓名列右缘 `.personnel-col-resize`（`role="separator"`）支持
  鼠标/触控拖动，方向键 16px 步进，Home / End 到最小 / 最大（96–420px），Esc 或双击重置为
  140px；用 `--personnel-name-width` 驱动全部行，本地存储键
  `scheduling-personnel-name-width`。键盘 + 刷新持久化的回归测试已通过。
- 最终检查：vitest **184 passed**；Playwright **62 passed，2 skipped**；lint 0 errors；npm audit 0。

## 关于 LeiBox

索引里的 120 个组件大多是玻璃/3D/粒子类展示组件（多数只提供 React 源码）。按「排期 / 拖拽 / 分享 / 标签」检索后，最接近的是 `velocity-drag`（日历惯性拖拽）与 `share-invite`（分享邀请面板）：

- `velocity-drag` 的 vanilla 包需要 TypeScript/bundler，引擎约 18KB；本项目是无构建原生 ES module，且现有拖拽回归测试已覆盖，直接引入风险大于收益，**未引入代码**。
- `share-invite` 需要 gsap 依赖，且 v3.91 有意把只读分享入口从访问控制面板移除，**未引入**。

因此本轮只吸收 de-ai-ui 的「间距、降噪、单主色、等宽数字、去 emoji」原则做保守收敛，没有照搬 LeiBox 的展示型动效。
