# 罐头场通告排期 — Docker 版本

> 当前源码：**v3.90**（本地开发，未发布镜像）| 已发布镜像：`sexyfeifan/scheduling-tool:3.89`

拍摄通告、人员调度和制作进度的 Docker 工作区，适合制片团队在 NAS 或服务器上共享排期。

[![Docker Pulls](https://img.shields.io/docker/pulls/sexyfeifan/scheduling-tool)](https://hub.docker.com/r/sexyfeifan/scheduling-tool)
[![Docker Image Size](https://img.shields.io/docker/image-size/sexyfeifan/scheduling-tool/latest)](https://hub.docker.com/r/sexyfeifan/scheduling-tool)
[![GitHub](https://img.shields.io/github/license/sexyfeifan/Scheduling-Tool-Docker)](https://github.com/sexyfeifan/Scheduling-Tool-Docker)

## 简介

| 版本 | 来源 | 使用方式 |
| --- | --- | --- |
| 源码 **v3.89** | `main`，注解标签 `v3.89` | 使用 `docker-compose.dev.yml` 隔离验收。 |
| 公开 Docker 镜像 **3.89** | `sexyfeifan/scheduling-tool:3.89`，Linux amd64 / arm64 | 双架构已回拉验证；`latest` 指向同一摘要。 |

本次升级与兼容性验收见 [v3.86–v3.89 发布记录](docs/RELEASE-v3.89.md)。源码和默认部署版本见 [version.json](version.json)。功能列表包含当前源码能力，新增功能和本地验收见 [CHANGELOG.md](CHANGELOG.md)，公开镜像见 [Docker Hub](https://hub.docker.com/r/sexyfeifan/scheduling-tool/tags)。

从源码部署到外网时，建议设置 `WORKSPACE_PASSWORD`（至少 12 位）和可选 `WORKSPACE_USERNAME`（默认 `admin`），
并通过 HTTPS 访问。浏览器登录一次工作区后，新增、移动、图片导出仍无需重复确认；
独立分享页继续使用原有可选令牌。留空保持原内网协作行为，不会强制修改既有部署。

单用户共享排期管理系统，所有用户看到相同数据，支持实时同步。Docker 一键部署，适用于 NAS、云服务器等任何支持 Docker 的环境。

**多架构支持**: ✅ AMD64 (Intel/AMD) | ✅ ARM64 (Apple Silicon, ARM服务器)

## 功能特点

### 核心排期

- 周视图排期管理（主视图，拖拽调整日期）
- 日视图（查看单日排期，左右切换日期）
- 月视图日历（项目/人员模式切换，显示每日排期名称）
- 人员排期矩阵（按自然月显示，按部门分组，角色颜色标记）
- 独立只读全景制作时间轴，展示渠道图标、制作节点、负责人、截止日期与完成数量
- 可选制作流程与结束时间，区分真实时间重叠和同日多项目提醒
- 项目添加 / 编辑 / 删除 / 复制（新增与移动免编辑密码确认）
- 卡片按项目类型鲜艳配色（平面=绿 / 视频=粉 / 直播=蓝 / 试做=紫 / 特殊=橘），支持自定义颜色
- 卡片以小图标显示微博、抖音、B 站、视频号、小红书投放平台，并用可旋转手机图标区分横屏与竖屏；自定义平台保留文字标签
- 项目名称最多显示两行，窄列自动截断并保留完整详情
- 人员姓名每行至多 2 人自动换行对齐
- 新增/编辑项目按基础信息、地点与人员、项目属性分区，桌面双列、移动端单列展示
- 多人字段可靠回填；历史项目中的人员即使已从当前设置名单移除也不会在编辑时丢失

### 效率工具

- 快速创建（一行输入自动解析项目字段）
- 批量操作（删除 / 移动 / 状态更新）
- 键盘快捷键（`Ctrl+K` 搜索 / `Ctrl+N` 新增 / `Ctrl+Z` 撤销 / `Ctrl+E` 导出）
- 移动手势（左滑下一周 / 右滑上一周 / 长按新建）
- 撤销 / 重做（支持多步）
- 粘贴识别（从剪贴板解析排期文本）
- 冲突预警（检测同一人同天多项目，支持跳转删除）

### 导出与集成

- 周视图图片导出（html2canvas，免密预览 + 下载 + 新标签页打开）
- 跨周数导出（选择起止日期，完整渲染多周排期）
- 月视图 / 人员视图图片导出
- 本周通告文字导出
- JSON / CSV 数据导出
- iCal 日历订阅（Apple / Google / Outlook）
- Webhook 推送（钉钉 / 飞书 / 企微 / 自定义）

### 管理功能

- 管理员密码验证
- 编辑密码保护（独立保存与明确清除，不会被分享设置意外覆盖）
- 独立只读工作台（`/canbox`，日/周/月/人员视图、实时同步、搜索、筛选、打印与图片导出；人员日期格加宽并支持两行项目名）
- 可选分享令牌（支持公开只读、随机生成令牌及一键清除保护）
- 数据备份 / 恢复（服务端备份 + 本地文件导入导出）
- 操作历史记录
- 动态职能管理（单选 / 多选 radio 切换）
- 项目类型管理（颜色选择器 + 还原默认 + 自动分配不重复颜色）
- 项目模板
- 数据管理（姓名更替 / 任务交接，支持并列人名自动拆分）

### 移动端适配

- 响应式布局：手机竖屏 / iPad 竖屏 / iPad 横屏 / 桌面端自适应
- 视口断点动态同步，窗口或设备方向变化后自动恢复正确的桌面/移动组件
- 移动端日/周视图：日期选择器（7天横向）+ 详情区（大面积卡片展示）
- 移动端月/人视图：日历/矩阵横向滚动
- 底部导航栏：日 / 周 / 月 / 人 / 更多
- 顶部保留新增与设置；撤销、预警、热力图和推送按 2×2 面板统一收纳
- 触摸区域 ≥ 44px，hover 效果禁用
- iOS Safari 下载兼容 / 新标签页降级
- viewport-fit=cover / safe-area-inset 适配

### UI 组件（Animal Island 风格）

- Switch 开关（动森规范 52×28px，黄色开启态）
- Select 自定义下拉（黄色下拉面板 + SVG chevron + pill 圆角）
- Radio 单选框（正圆 16px + 薄荷绿选中）
- Card 卡片（纯色背景 + 类型鲜艳配色 + 人员彩色圆点）
- Modal 弹窗（奶油底 + zoom-in 动画）
- Toast 提示（花纹底 + 类型边框色）
- HUD 时钟（周几 + 日期 + 时分秒，冒号闪烁）
- SVG 图标（40+ Feather 风格，替代 emoji）
- 产品化信息层级（主要操作 / 分段视图 / 更多工具 / 项目操作菜单）

### PWA 与离线

- Service Worker 预缓存静态资源（网络优先策略，确保更新及时生效）
- API 数据始终实时请求且不写入浏览器缓存，避免敏感数据离线泄露
- 支持「添加到主屏幕」
- 强制刷新按钮（清除 SW + Cache Storage）

---

## 快速开始

### 使用 Docker Hub 镜像（推荐）

```bash
# 创建目录
mkdir -p scheduling-tool && cd scheduling-tool

# 创建 docker-compose.yml
cat > docker-compose.yml << 'EOF'
services:
  scheduling-tool:
    image: sexyfeifan/scheduling-tool:3.89
    container_name: scheduling-tool
    user: "0:0"
    ports:
      - "3000:3000"
    volumes:
      - ./data:/app/data
      - ./backups:/app/backups
    environment:
      - DATA_DIR=/app/data
      - BACKUP_DIR=/app/backups
      - BACKUP_PASSWORD=${BACKUP_PASSWORD:?请先在 .env 中设置至少12位管理员密码}
      - CORS_ORIGINS=${CORS_ORIGINS:-}
      - TRUST_PROXY=${TRUST_PROXY:-}
      - BACKUP_RETENTION_COUNT=${BACKUP_RETENTION_COUNT:-30}
      - HISTORY_DAILY_LIMIT=${HISTORY_DAILY_LIMIT:-200}
      - HISTORY_RETENTION_DAYS=${HISTORY_RETENTION_DAYS:-90}
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 10s
      start_period: 15s
      retries: 3
EOF

# 必填：写入至少 12 位独立管理员密码
cat > .env << 'EOF'
BACKUP_PASSWORD=replace-with-a-strong-admin-password
EOF

# 启动已发布的 v3.89 镜像
docker compose up -d

# 访问 http://localhost:3000
```

### 从源码构建

先打开上述版本的本地检出，在含 `docker-compose.dev.yml` 的项目根目录运行：

```bash
# 必填：复制配置并设置至少 12 位管理员密码
cp -n .env.example .env

# 独立开发环境：本地构建，不上传，不挂载现有生产数据
docker compose -f docker-compose.dev.yml up -d --build
# 默认访问 http://127.0.0.1:3103 ，数据保存在 .dev-data / .dev-backups
```

v3.62 起为兼容旧版本由 root 创建的 `data/` 与 `backups/` 目录，镜像和 Compose
均明确使用 `root (0:0)` 运行。请只挂载应用所需的数据目录，不要额外挂载宿主机敏感路径。

本地不使用 Docker 时，请使用 Node.js 22（与镜像一致），在 `server/` 执行 `npm ci` 后启动。
切换 Node.js 主版本后需重新安装依赖，避免 SQLite 原生模块版本不匹配。

### 工作区登录和独立备份副本

在项目的 `.env` 中设置 `WORKSPACE_PASSWORD`（至少 12 位）可启用工作区登录。用户名默认 `admin`，可用 `WORKSPACE_USERNAME` 指定。管理员可在访问控制中继续配置独立的只读分享。管理员备份权限仍使用 `BACKUP_PASSWORD`。

设置 `BACKUP_VERIFY_AFTER_CREATE=1` 后，每次备份都在临时 SQLite 库中做恢复演练。若要开启独立备份副本，将 `.env` 的 `BACKUP_REPLICA_DIR` 设为 `/app/backup-replica`，并添加一个挂载文件，例如 `compose.replica.yml`：

```yaml
services:
  scheduling-tool:
    volumes:
      - /absolute/path/to/independent-backups:/app/backup-replica
```

将宿主路径换成实际可写目录，优先使用独立存储。运行 `docker compose -f docker-compose.yml -f compose.replica.yml up -d` 应用配置。用于开发 Compose 时，将挂载文件中的服务名换为 `scheduling-tool-dev`。NAS 自建 Compose 可将变量与挂载添加到原服务，沿用现有端口和数据目录。

### 更新到已发布的 3.89

v3.89 已上传 Docker Hub，`3.89` 与 `latest` 标签指向同一多架构镜像。
将 Compose 中的镜像标签设为 `3.89` 后执行以下操作；升级前请另存完整数据备份，保留原有 `data/`、`backups/` 挂载和管理员密码。

```bash
docker compose pull && docker compose up -d
```

### 构建多架构镜像（开发者）

```bash
# 仅本地验收，独立挂载 .dev-data 与 .dev-backups
docker compose -f docker-compose.dev.yml up -d --build

# 只有明确批准发布时执行；版本须与 version.json 一致，运行质量门禁
DOCKERHUB_NAMESPACE=sexyfeifan VERSION=3.89 bash scripts/docker-build-push.sh
```

部署、API 和兼容性说明见 [部署指南](DEPLOYMENT_GUIDE.md)、[API 文档](docs/API.md)和[版本策略](VERSIONING.md)。数据结构版本为 3，备份格式为 2，更新前先备份现有数据。

---

## 访问路径

| 路径 | 说明 |
|------|------|
| `http://localhost:3000` | 主编辑页面 |
| `http://localhost:3000/canbox` | 独立只读工作台（需在管理后台启用，可自定义路径） |
| `http://localhost:3000/api/health` | 公开存活检查 |
| `http://localhost:3000/api/ready` | 数据库与存储就绪检查 |

## API 端点

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/health` | GET | 健康检查 |
| `/api/ready` | GET | 数据库与存储就绪检查 |
| `/api/admin/diagnostics` | GET | 管理员运行诊断（需管理员密码） |
| `/api/version` | GET | 版本信息 + BUILD_DATE |
| `/api/schedules` | GET/POST | 排期 CRUD |
| `/api/schedules/search` | GET | 搜索排期 |
| `/api/schedules/batch` | POST | 批量操作 |
| `/api/schedules/conflicts` | GET | 冲突检测 |
| `/api/calendar` | GET | iCal 订阅 |
| `/api/export/json` | GET | JSON 导出 |
| `/api/export/excel` | GET | CSV 导出 |
| `/api/statistics` | GET | 统计数据 |
| `/api/share/bootstrap` | GET | 独立只读工作台数据（校验分享路径/令牌） |
| `/api/share/events` | GET | 只读工作台实时失效通知 |
| `/api/settings` | GET/POST | 设置管理 |
| `/api/history` | GET | 操作历史 |
| `/api/webhook/*` | POST | Webhook 测试与推送（需管理员密码） |
| `/api/backup` | POST | 创建备份（需管理员密码） |
| `/api/backups` | GET/DELETE | 列出或删除备份（需管理员密码） |
| `/api/backups/export` | GET | 下载带校验和的完整备份（需管理员密码） |
| `/api/backups/inspect` | POST | 恢复前检查上传备份（需管理员密码） |
| `/api/backups/import` | POST | 原子导入并恢复上传备份（需管理员密码） |
| `/api/restore` | POST | 从服务端备份恢复（需管理员密码） |
| `/api/verify-password` | POST | 密码验证 |

---

## 发布前验证

```bash
./scripts/release-check.sh
node scripts/verify-backups.mjs /path/to/backup.json
node scripts/verify-database-upgrade.mjs /path/to/app.db
# 镜像验收可选：以只读方式挂载实际旧备份，全部恢复到临时数据库
LEGACY_BACKUP_DIR=/path/to/old/backups SMOKE_PLATFORM=linux/arm64 bash scripts/verify-image-compatibility.sh sexyfeifan/scheduling-tool:3.89
```

发布门禁会检查版本一致性、前端依赖图、Lint、完整依赖安全审计、上海/UTC 双时区测试、六个历史版本数据库与备份兼容、Compose 配置；镜像发布另执行桌面/手机浏览器回归。备份与数据库升级验证脚本都只操作隔离临时副本，不修改工作区或生产数据。

---

## 技术栈

- **后端**: Node.js 22 + Express + pino 日志
- **数据库**: SQLite (better-sqlite3)
- **前端**: 原生 JavaScript (ES Modules)
- **图片导出**: html2canvas
- **实时同步**: Server-Sent Events (SSE)
- **部署**: Docker / Docker Compose

## 部署要求

- Docker Engine 20.10+
- Docker Compose v2+
- 2GB+ 磁盘空间
- 1GB RAM

## 环境变量

| 变量名 | 默认值 | 说明 |
|--------|--------|------|
| `PORT` | `3000` | 服务端口 |
| `DATA_DIR` | `/app/data` | 数据目录 |
| `BACKUP_DIR` | `/app/backups` | 备份目录 |
| `BACKUP_PASSWORD` | 无，必填 | 管理员密码，至少 12 位；未设置时拒绝启动 |
| `CORS_ORIGINS` | 空 | 允许的跨域来源，逗号分隔；空表示仅同源 |
| `TRUST_PROXY` | 空 | 可信反向代理层数/规则；仅在明确使用代理时设置 |
| `BACKUP_RETENTION_COUNT` | `30` | 自动备份保留份数（1–365） |
| `HISTORY_DAILY_LIMIT` | `200` | 新操作单日最多保留条数（0–10000；0 关闭此项清理）；恢复导入的历史受保护 |
| `HISTORY_RETENTION_DAYS` | `90` | 新操作保留天数（0–3650；0 关闭此项清理）；恢复导入的历史受保护 |
| `BUILD_DATE` | 自动生成 | 镜像构建日期（Dockerfile ARG 注入）|

## 数据持久化

```
./data     → /app/data     (排期数据 + SQLite)
./backups  → /app/backups  (备份文件)
```

---

## 更新日志

当前产品化版本的完整变更记录见 [`CHANGELOG.md`](CHANGELOG.md)。下面保留早期里程碑摘要供追溯。

### v3.33 (2026-07-07) - 里程碑版本：代码质量 + 移动端 + 导出 + 子页面

#### 🐛 Bug 修复
- **导出颜色淡修复**: 颜色烘焙循环从 DOM detach 状态移到 `appendChild` 之后执行，`getComputedStyle` 正确返回 CSS 类颜色
- **拖拽监听器泄漏**: 每次 `renderSchedule()` 重复添加 28 个监听器，改用 `dataset.dragBound` 只绑定一次
- **null 检查**: `showToast` / `renderSchedule` 中 `getElementById` 结果添加 null 守卫
- **闭包作用域修复**: `renderMobileDayPicker` 暴露到 `window`，修复 `renderSchedule`（全局函数）无法调用闭包内函数
- **桌面端误显移动端组件**: `renderMobileDayPicker` 添加 `mobile-device` class 检查

#### 📱 移动端响应式重构
- **设备检测**: UA + `maxTouchPoints > 0` + `ontouchstart` 三重检测，覆盖所有触屏设备
- **日/周视图统合**: 移动端日视图和周视图共享日期选择器 + 详情区
- **日期选择器**: 7 天横向排列（日期名 + 日期数字 + 项目数），可滚动，选中态高亮
- **详情区**: 点击日期后下方大面积显示当日项目卡片（含删除/复制/新增按钮）
- **自动选中**: 进入页面自动选中今天并显示当日项目，无需手动点击
- **周切换同步**: 左右切换周数时，日期选择器和详情区自动跟随更新
- **底部导航栏**: 日/周/月/人/导出 5 个按钮，触屏设备始终显示
- **工具栏保留**: 所有触屏设备完整显示桌面端工具栏
- **iPad 横屏**: 1024-1199px 紧凑样式（字号/间距缩小，7 列完整显示）
- **CSS 控制**: `body.mobile-device` + `body.view-xxx` class 控制各视图元素显隐

#### 🔗 独立只读页面
- **路径**: `/canbox`（管理员可自定义）
- **控制**: 管理后台可开关、设置路径，并选择公开访问或令牌保护
- **独立界面**: 不加载主工作台和任何编辑、设置、备份或推送入口
- **展示视图**: 日 / 周 / 月 / 人员排期，支持搜索、状态筛选、详情、打印和图片导出
- **实时同步**: 通过专用只读 SSE 接收更新通知，自动刷新权威数据
- **访问保护**: 令牌完全可选；开启后可随机生成、显示或重新生成，关闭后地址无需令牌
- **权限隔离**: 编辑密码与分享设置独立保存，未提交字段保持原值
- **隐私控制**: 页面和数据均禁止缓存与搜索引擎索引

#### 🏗️ 基础设施
- **SW 缓存**: 网络优先策略，确保更新及时生效，缓存名随版本更新
- **BUILD_DATE**: Dockerfile ARG 注入构建日期，`/api/version` 返回真实 build 时间
- **强制刷新按钮**: 版本号旁 🔄 按钮，清除 SW + Cache Storage + 强制重载

### v3.00 (2026-07-06) - 类型颜色系统重构

- 集中式类型颜色管理（`DEFAULT_TYPE_COLORS` + 15 色池）
- 药丸标和卡片背景同色系
- 设置页颜色选择器 + 还原默认 + 自动分配不重复颜色
- 默认类型：平面=绿 / 视频=粉 / 直播=蓝 / 试做=紫 / 特殊=橘

### v2.89 (2026-06-29) - 多视图 + 导出 + 管理功能

- 日/周/月/人四视图完整实现
- 周/月/人员视图图片导出
- 管理员密码修复 + 数据管理 + 访问控制
- 动森风格 UI 组件

### v2.63 (2026-06-23) - 稳定性与安全性

- SSE 无限重连修复 + 指数退避
- 备份恢复事务保护
- bcrypt cost factor 12
- 多架构 Docker 镜像（AMD64 + ARM64）
