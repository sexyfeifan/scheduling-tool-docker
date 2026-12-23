# 罐头场通告排期 — Docker 版本

> 当前源码：**v3.92**（本地开发，未发布镜像）| 已发布镜像：`sexyfeifan/scheduling-tool:3.91`

面向拍摄和内容制作团队的自托管排期工作台。用日、周、月和人员视图统筹项目，通过独立只读页面分享拍摄安排。支持在 NAS 或服务器上部署，团队变更实时同步。

[![Docker Pulls](https://img.shields.io/docker/pulls/sexyfeifan/scheduling-tool)](https://hub.docker.com/r/sexyfeifan/scheduling-tool)
[![Docker Image Size](https://img.shields.io/docker/image-size/sexyfeifan/scheduling-tool/latest)](https://hub.docker.com/r/sexyfeifan/scheduling-tool/tags)

## v3.92 更新

- **拖拽惯性反馈**。桌面周视图拖动卡片时显示跟随指针的浮层，随拖动速度轻微倾斜、缩放，并在底部提示目标日期；原有保存、冲突校验和触屏长按流程不变。
- **人员列宽拖动**。人员视图姓名列右缘可以拖动调宽；方向键微调，Home / End 到最小 / 最大，Esc 或双击恢复默认，偏好保存在浏览器。
- **无障碍与可读性**。卡片不再嵌套可交互控件，新增独立的「打开详情」按钮；对比度、状态与类型标签、表单控件名称按 WCAG AA 修正。
- **字体自托管**。Nunito 与 Noto Sans SC 子集移入本地资源，不再请求外部字体 CDN；CSP 只允许同源字体。

完整变更和验证结果见 [更新日志](CHANGELOG.md)和 [v3.92 发布与验收记录](docs/RELEASE-v3.92.md)。

## 功能

| 场景 | 功能 |
| --- | --- |
| 排期工作台 | 日、周、月、人员视图。支持项目新增、编辑、复制、移动、批量操作和撤销。桌面端可拖动周卡，手机端可长按已有卡片选日期。 |
| 卡片和人员 | 类型配色、投放平台及横竖屏图标、人员分工、项目模板。编辑旧项目时会保留未改动的历史人员值。 |
| 通告与协调 | 周通告文字、粘贴提取项目名称、人员冲突预警、工作量热力图和 Webhook 推送。 |
| 独立只读看板 | 已启用的看板沿用原访问路径。提供日、周、月、人员和全景排期，支持搜索、筛选、打印和导出当前视图。人员日期列可调宽。 |
| 导出与集成 | 编辑页支持周图、跨周范围、月图及人员排期图片。提供业务 JSON、CSV 和 iCal 订阅。AI 读取指南提供可复制的提示词、curl 命令和只读 JSON 快照。 |
| 数据管理 | 服务器备份、完整备份下载、旧备份预检与恢复、操作历史、姓名更替和任务交接。 |

桌面工作台可用 `Ctrl/Cmd+N` 新增、`Ctrl/Cmd+S` 保存打开的项目表单、`Ctrl/Cmd+E` 导出周图。焦点在表单输入区外时，可以用左右方向键换周。手机端使用底部导航切换日、周、月、人员视图和更多工具。

## Docker 部署

发布镜像支持 Linux AMD64 和 ARM64。需要 Docker Engine 和支持 `up --wait` 的 Docker Compose v2。生产部署建议使用明确的版本标签。当前 `3.91` 与 `latest` 指向同一双架构镜像。 [Docker Hub 标签](https://hub.docker.com/r/sexyfeifan/scheduling-tool/tags)

### 全新安装

1. 在独立部署目录放入仓库随已发布版本提供的 [docker-compose.yml](docker-compose.yml) 和 [.env.example](.env.example)。
2. 在该目录创建挂载目录和环境文件，再编辑 `.env`，用至少 12 个字符的独立管理员密码替换 `BACKUP_PASSWORD` 的示例值。

   ```bash
   mkdir -p data backups
   cp -n .env.example .env
   chmod 600 .env
   ```

3. 检查配置、拉取镜像并启动。

   ```bash
   docker compose config --quiet
   docker compose pull
   docker compose up -d --wait
   curl --fail --silent --show-error http://127.0.0.1:3000/api/ready
   ```

4. 打开 `http://localhost:3000/`，进入「管理员设置 → 备份与恢复」创建首份备份。Compose 默认以 `0:0` 运行，兼容旧版本创建的数据目录。

| 宿主机目录 | 容器目录 | 内容 |
| --- | --- | --- |
| `./data` | `/app/data` | 排期、设置、模板和历史的 SQLite 持久化文件 |
| `./backups` | `/app/backups` | 服务端备份与恢复点 |

### 升级已有实例

1. 从管理后台导出**完整备份**。保存原 Compose、`.env` 和一致的 SQLite 物理副本。可以先停止服务再复制整个数据目录，也可以使用 SQLite 一致性备份。
2. 在原有 Compose 中仅将镜像标签改为 `sexyfeifan/scheduling-tool:3.91`，保留现有端口、挂载、运行用户、环境变量和重启策略。
3. 在原部署目录执行以下命令。飞牛 OS 可在「Docker → Compose」对原项目完成拉取和重建。

   ```bash
   docker compose config --quiet
   docker compose pull
   docker compose up -d --wait
   ```

4. 用原访问地址检查 `/api/ready` 的版本和各存储状态，再核对项目、模板和原操作历史。飞牛等 NAS 的相对挂载路径以原 Compose 项目目录为基准。 [部署与回退指南](DEPLOYMENT_GUIDE.md)

### 备份与恢复

- 从「备份与恢复」下载带校验和的完整备份。其中包含排期、设置、项目模板和操作历史。业务 JSON 或 CSV 导出用于交换排期数据。
- 恢复前先在隔离实例预检，核对备份来源、项目、模板和历史。网页支持预检和恢复不超过 64 MiB 的本地文件，较大文件可使用服务端归档。旧备份缺少历史或部分私密设置时，应用会在预检中提示，并保留恢复目标中已有的对应数据。
- v3.91 使用数据结构版本 3、备份格式版本 2。已验证 v3.90 的现有数据库直接升级与完整备份恢复，也覆盖了其他历史 3.x 版本及三份真实 2.x 归档。 [兼容性验收记录](docs/RELEASE-v3.91.md)

## 访问控制

| 配置 | 用途 |
| --- | --- |
| `BACKUP_PASSWORD` | 必填，至少 12 个字符。用于管理员验证，以及备份、恢复和诊断等管理操作。 |
| `WORKSPACE_PASSWORD` 与 `WORKSPACE_USERNAME` | 可选。设置至少 12 个字符的工作区密码可保护编辑入口和业务接口，用户名默认 `admin`。公网部署使用 HTTPS。 |
| 编辑密码 | 在管理界面设置，保护编辑、删除等操作。新增、移动和图片导出无需重复输入编辑密码。 |

已配置的旧只读看板继续使用原路径和访问权限。

## 其他部署配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口。Compose 通常通过 `ports` 左侧设置宿主机访问端口。 |
| `DATA_DIR` / `BACKUP_DIR` | `/app/data` / `/app/backups` | 镜像内数据与备份目录。 |
| `CORS_ORIGINS` | 空 | 逗号分隔的跨域来源。留空仅允许同源。 |
| `TRUST_PROXY` | 空 | 可信反向代理层数或规则。 |
| `BACKUP_RETENTION_COUNT` | `30` | 普通服务端备份保留份数，范围 1–365。 |
| `HISTORY_DAILY_LIMIT` | `200` | 新操作单日保留上限，范围 0–10000。填 0 关闭此项清理。 |
| `HISTORY_RETENTION_DAYS` | `90` | 新操作保留天数，范围 0–3650。填 0 关闭此项清理。 |
| `BACKUP_VERIFY_AFTER_CREATE` | `0` | 填 `1`，创建备份后在临时 SQLite 库中验证恢复。 |
| `BACKUP_REPLICA_DIR` | 空 | 独立备份副本的容器内路径。启用时需额外挂载可写的独立存储。 |

## 开发与验证

在源码根目录创建 `.env` 并填好管理员密码后，使用开发 Compose。本地访问 `http://127.0.0.1:3103/`，开发数据写入 `.dev-data` 和 `.dev-backups`。

```bash
docker compose -f docker-compose.dev.yml up -d --build --wait
curl --fail --silent --show-error http://127.0.0.1:3103/api/ready
```

本地开发使用 Node.js 22.12 或更高的 22.x 版本，与镜像环境一致。准备服务依赖后，可执行版本、双时区、历史备份兼容及浏览器检查。浏览器测试使用独立数据库。

```bash
npm --prefix server ci
bash scripts/release-check.sh
(cd server && npx playwright install chromium webkit)
SCHEDULING_WEBKIT=1 npm --prefix server run test:browser
```

正式发布的版本号、源码标签、双架构镜像验收及仓库同步流程见 [版本策略](VERSIONING.md)。

## 文档与入口

| 路径 | 用途 |
| --- | --- |
| `/` | 排期编辑工作台 |
| `/canbox` | 已启用的旧只读看板的默认路径 |
| `/ai/guide` | AI 读取指南，从工作台的「更多」打开。沿用工作区登录，可复制提示词与 curl 命令，或下载排期 JSON。 |
| `/api/health` | 存活检查 |
| `/api/ready` | 数据库、数据目录和备份目录的就绪检查 |
| `/api/version` | 应用版本与构建日期 |

应用使用原生 JavaScript、Node.js、Express 和 SQLite，采用 SSE 同步视图，使用 html2canvas 导出图片。更多资料见 [部署指南](DEPLOYMENT_GUIDE.md)、[API 文档](docs/API.md)、[Webhook 模板](WEBHOOK_TEMPLATES.md)、[版本元数据](version.json)及[更新日志](CHANGELOG.md)。
