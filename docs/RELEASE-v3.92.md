# v3.92 发布与验收记录

2026 年 12 月 24 日。默认 Docker Compose 镜像为 `sexyfeifan/scheduling-tool:3.92`。数据结构版本仍为 3，备份格式版本仍为 2，本次无数据库结构变更。

## 功能变更

- **拖拽惯性反馈**：桌面周视图拖动卡片时出现跟随指针的 `.drag-ghost`，根据拖动速度轻微倾斜、缩放，并在底部显示「松开放到 周二 · 12/22」的目标日期提示。沿用原有 HTML5 拖放、保存与冲突校验；触屏长按移动流程不变；`prefers-reduced-motion` 下不启用浮层。
- **人员列宽拖动**：人员视图姓名列右缘新增 `role="separator"` 手柄，可鼠标 / 触控拖动；方向键 16px 步进，Home / End 到 96 / 420px 界限，Esc 或双击恢复 140px。宽度用 `--personnel-name-width` 驱动并保存在 localStorage（`scheduling-personnel-name-width`）。
- **无障碍与可读性**：卡片外层不再是 `role="button"`，新增独立的 `.project-card-open` 按钮；修复 WCAG AA 对比度、标签底色、表单控件可访问名称和可滚动区域焦点。周 / 日 / 月 / 人员视图、只读看板与项目弹窗 axe 违规清零。
- **字体自托管**：Nunito 拉丁子集 + Noto Sans SC GB2312 子集（variable woff2）移入 `client/assets/fonts/`，删除 Google Fonts / fonts.loli.net 外链；CSP `font-src` 与 `style-src` 收回同源。
- **其他**：顶部彩虹装饰条收敛为单一主色；全站等宽数字；除 `🈚️` 空状态外的装饰性 emoji 改用文字或线性 SVG 图标；`semver` 升级到 7.8.6（`npm audit` 0）。

## 回归与数据兼容

- 服务与模块回归在 UTC 和上海时区各通过 184 项（21 个测试文件）。
- 浏览器回归：桌面 Chromium、手机 Chromium 与 Android 触屏共 **62 passed，2 skipped**（跳过 1 项仅触屏用例与 1 项仅桌面拖拽用例）。
- 新增回归：卡片主操作结构、对比度色值、自托管字体与 CSP、拖拽浮层与目标日期提示、人员列宽键盘调节与刷新持久化。
- v3.72 及 v3.80 至 v3.91 共 13 个历史版本通过隔离数据库升级、旧备份恢复与重新导出验证；另单独验证了 v3.91 → v3.92 的数据库、旧备份和往返导出。
- `npm audit --omit=dev` 为 0；ESLint 0 errors；`check-client` 与 `check-version` 通过。

## 源码与镜像

- GitHub 与 Forgejo 的 `v3.92` 标签指向源码提交 `bae332bf224410114350c30df55f84cfc7db924e`。
- Docker Hub `3.92` 和 `latest` 索引摘要均为 `sha256:c6fc98118bdb687f6689f81516b9a87af0ffdc9d85a0a8beba37470be6bde719`。两个架构均回拉，核验版本、源码修订、就绪检查与备份恢复。
- Linux AMD64 摘要 `sha256:5fb9c3f0e2c8d436020f3596ea3f5f12ee151364aed7be3c8a74b1790643460b`。
- Linux ARM64 摘要 `sha256:18ab69f80965fc735d8dd07873024136b94e7a66d2c0630631d22b38237068bb`。
