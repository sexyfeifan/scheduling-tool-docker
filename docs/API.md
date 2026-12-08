# 罐头场通告排期系统 — API 文档

> 版本：v3.91（本地开发）| Base URL: `/api`
> 更新日期：2026-12-06

---

## 目录

- [认证](#认证)
- [系统](#系统)
- [排期](#排期)
- [独立只读分享](#独立只读分享)
- [AI 读取指南](#ai-读取指南)
- [设置](#设置)
- [备份](#备份)
- [Webhook](#webhook)
- [SSE 实时推送](#sse-实时推送)

---

## 认证

所有需要认证的接口通过 HTTP Header 传递密码：

| Header | 说明 |
|--------|------|
| `x-admin-password` | 管理员密码 |
| `x-edit-password` | 编辑密码 |

- **只读接口**（GET）通常不需要密码
- **新增项目与移动项目**不需要编辑密码，图片导出也不需要密码
- **编辑、删除及其他写入接口**需要编辑密码
- **管理接口**（访问设置、备份列表）需要管理员密码
- **全局写入保护（维护模式）**开启时仍会阻止新增和移动；管理员请求可恢复访问

密码验证失败返回 `401 Unauthorized`。

可选环境变量 `WORKSPACE_PASSWORD` 为工作区增加 HTTP Basic 认证（用户名由 `WORKSPACE_USERNAME` 设置，默认 `admin`）。默认不启用；启用后编辑页和业务接口需要工作区认证，但公开就绪检查与独立分享入口保留。生产环境通过 HTTPS 访问。此认证与编辑密码、管理员密码分别校验。

---

## 系统

### GET /api/health

健康检查。无需认证。

**响应：**
```json
{
  "status": "ok",
  "version": "3.80",
  "uptimeSeconds": 3600,
  "startedAt": "2026-08-29T10:00:00.000Z"
}
```

公开响应不会包含数据目录、备份目录或业务数据统计。

### GET /api/ready

数据库和持久化目录就绪检查。无需认证；任一检查失败时返回 `503`。

```json
{
  "status": "ready",
  "version": "3.80",
  "checks": {
    "database": "ok",
    "dataStorage": "ok",
    "backupStorage": "ok"
  }
}
```

### GET /api/admin/diagnostics

详细运行诊断。必须提供 `x-admin-password`，包含 SQLite 快速一致性、迁移、数据计数、磁盘容量和备份状态。

### GET /api/version

获取版本信息。无需认证。

**响应：**
```json
{
  "version": "3.80",
  "createDate": "2026-01-01",
  "buildDate": "2026-06-20"
}
```

---

## 排期

### POST /api/schedules/personnel

人员历史改名或交接，需要编辑密码，并遵守 API 写入保护。以小请求描述操作，不上传全部历史排期，不受 `/schedules/dates` 的 366 日期限制。

```json
{
  "action": "rename",
  "source": { "name": "原姓名", "roleKey": "director" },
  "target": { "name": "新姓名" }
}
```

改名的 `source.roleKey` 可设为 `null`，表示所有已配置职能及标准职能。`action: "transfer"` 时，来源和目标都必须提供有效 `roleKey`，支持跨职能交接。改名同时更新常用人员选项；交接保留其他成员。

服务端在同一个立即事务中读取当前排期并更新所有受影响日期、设置和操作记录，任一排期或设置写入失败则回滚。项目 ID、制作流程及未知字段继续保留。响应包含 `affectedProjects`、`affectedFields`、`optionsChanged` 和当前完整 `schedules`。

无效参数返回 `400`；认证失败返回 `401`；维护模式返回 `403`。原有日期保存与备份接口继续兼容。

### GET /api/schedules

获取排期数据。无需认证。

**查询参数：**

| 参数 | 类型 | 说明 |
|------|------|------|
| `startDate` | string | 起始日期，格式 `YYYY-MM-DD` |
| `endDate` | string | 结束日期，格式 `YYYY-MM-DD` |

不传参数则返回全部排期。

**响应：**
```json
{
  "2026-06-20": [
    {
      "id": "proj_abc123",
      "name": "项目名称",
      "type": "视频",
      "location": "棚A",
      "director": "张三",
      "photographer": "李四",
      "production": "王五",
      "startTime": "09:00",
      "laodao": false,
      "status": "confirmed",
      "isAdvertiser": false,
      "advertiserNo": ""
    }
  ]
}
```

**项目字段：**

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | 项目名称 |
| `type` | string | 类型：视频/平面/试做/外拍/直播 |
| `location` | string | 拍摄场地 |
| `director` | string | 导演 |
| `photographer` | string | 摄影师 |
| `production` | string | 制片 |
| `rd` | string | 研发 |
| `operational` | string | 运营 |
| `audio` | string | 录音 |
| `business` | string | 商务 |
| `startTime` | string | 开始时间，格式 `HH:mm` |
| `endTime` | string | 可选结束时间；早于或等于开始时间时按次日结束计算 |
| `workflow` | object | 可选制作流程：`schemaVersion: 1`、`owner`、`dueDate`、`nodes`；节点包含稳定 `id`、`title`、`assignee`、`dueDate`、`status`（todo/doing/done）、`completedAt` |
| `laodao` | boolean | 是否老刀 |
| `status` | string | 状态：confirmed/pending |
| `isAdvertiser` | boolean | 是否广告商单 |
| `advertiserNo` | string | 广告商单项目号 |
| `customFields` | object | 自定义职能字段 |

### POST /api/schedules

保存排期。需要编辑密码。

页面提交时附带 `expectedProjects`（此前读取的完整项目数组）。如当天数据已变化，
返回 `409 SCHEDULE_CONFLICT` 且不写入。空 `projects` 会清空该日期。
旧调用方可不传快照以保持兼容，但这类写入不具备并发覆盖保护。

**请求体：**
```json
{
  "date": "2026-06-20",
  "projects": [
    {
      "name": "项目名称",
      "type": "视频",
      "location": "棚A",
      "startTime": "09:00"
    }
  ]
}
```

**响应：**
```json
{ "message": "保存成功" }
```

**错误：**

| 状态码 | 说明 |
|--------|------|
| 400 | 日期格式无效或 projects 不是数组 |
| 401 | 编辑密码错误 |
| 403 | API 只读模式已启用；响应包含 `code: API_READ_ONLY` 与关闭位置提示 |
| 409 | 快照与当前排期不一致，未覆盖任何数据 |

### PATCH /api/schedules/projects/:id

编辑一个项目或改变项目日期。需要编辑密码。请求体包含 `sourceDate`、目标 `date`、
更新后的 `project` 和打开编辑表单时的完整 `expectedProject`。
服务器校验稳定 ID 和旧项目快照后，一次性保存源日期与目标日期，失败全部回滚。
项目已被修改、移动或删除时返回 `409 SCHEDULE_CONFLICT`，项目 ID 不改变。

响应包含 `project`、保存后的完整 `schedules` 映射，以及操作前的 `beforeSchedules` 映射。

### POST /api/schedules/dates

供多日撤销及同名项目组同步使用。需要编辑密码。

请求体为 `{ "changes": [...] }`，每项含 `date`、目标 `projects`、旧 `expectedProjects`。
日期不得重复，单次最多 366 个日期、每日期最多 500 个项目。
先验证全部日期的旧快照，再在单个事务中写入；任意日期冲突返回 `409 SCHEDULE_CONFLICT`，
全部不写入。成功返回 `schedules` 完整映射。

### POST /api/schedules/projects

向指定日期追加一个新项目。无需编辑密码；服务器会生成全局唯一项目 ID，并返回当天的完整项目列表。

**请求体：**

```json
{
  "date": "2026-06-20",
  "project": {
    "name": "项目名称",
    "type": "视频",
    "location": "棚A",
    "startTime": "09:00"
  }
}
```

**响应：**

```json
{
  "message": "项目创建成功",
  "date": "2026-06-20",
  "project": { "id": "project_abc123", "name": "项目名称" },
  "projects": [{ "id": "project_abc123", "name": "项目名称" }]
}
```

维护模式开启时返回 `403 API_READ_ONLY`。

响应额外包含 `beforeProjects`（追加前的当天项目数组），供准确撤销使用。

### POST /api/schedules/batch

按稳定项目 ID 在单个数据库事务中批量删除、移动或更新状态。页面拖拽移动使用此接口，避免跨日期分别保存造成部分成功。

- `action: "move"`：无需编辑密码
- `action: "delete"`、`action: "updateStatus"`：需要编辑密码
- 维护模式开启时，所有动作仍会返回 `403 API_READ_ONLY`

**移动请求：**

```json
{
  "action": "move",
  "projectIds": ["project_abc123"],
  "params": { "targetDate": "2026-06-21" }
}
```

**响应：**

```json
{ "success": true, "affected": 1, "message": "已移动 1 个项目" }
```

v3.72 响应额外包含操作前 `beforeSchedules` 和操作后 `schedules` 完整映射。

v3.86 移动请求可在 `params.expectedSourceDate` 提供操作时所在日期。项目已离开该日期时返回 `409 SCHEDULE_CONFLICT`。响应中的 `changedDates` 是本次实际写入的日期，撤销时按这些日期读取前后快照。旧调用仍可只发送目标日期。
移动后目标日期超过 500 个项目时返回 `409`，不会截断或移动任何项目。

### DELETE /api/schedules/:date

删除指定日期的排期。需要编辑密码。

可在请求体传入 `expectedProjects` 快照；当前数据不匹配时返回 `409 SCHEDULE_CONFLICT`，不会删除。

**路径参数：**

| 参数 | 说明 |
|------|------|
| `date` | 日期，格式 `YYYY-MM-DD` |

**响应：**
```json
{ "message": "删除成功" }
```

**错误：**

| 状态码 | 说明 |
|--------|------|
| 400 | 日期格式无效 |
| 401 | 编辑密码错误 |
| 404 | 未找到指定日期的排期 |

---

## 独立只读分享

已启用的只读看板默认访问 `/canbox`。既有自定义路径和可选令牌继续生效。该地址返回独立的 `readonly.html`。

### GET /api/share/bootstrap

返回只读工作台所需的版本、排期和经过精简的展示设置。

**查询参数：**

| 参数 | 说明 |
|------|------|
| `path` | 后台配置的分享路径，例如 `canbox` |
| `token` | 可选分享令牌；后台配置令牌后必须提供 |

响应设置只包含职能与人员展示字段，不包含访问控制、Webhook、项目模板、备份或历史数据。响应使用 `Cache-Control: private, no-store, max-age=0` 和基于应用版本、数据代次与内容版本的 ETag。`If-None-Match` 相同时返回 304，仍先校验分享开关和令牌；客户端仅在已有缓存时复用快照。

### GET /api/share/events

独立只读工作台 SSE 通道。查询参数与 `bootstrap` 相同。排期发生变化时仅发送：

```json
{ "type": "invalidate", "at": "2026-09-08T08:00:00.000Z" }
```

客户端收到通知后重新读取 `bootstrap`，SSE 本身不携带完整项目内容。

`/api/share/*` 对 POST、PUT、PATCH、DELETE 统一返回：

```json
{ "message": "只读分享接口不接受写入操作", "code": "SHARE_READ_ONLY" }
```

---

## AI 读取指南

### GET /api/ai/schedule

读取当前工作区排期。开启 `WORKSPACE_PASSWORD` 时，沿用编辑工作区的 HTTP Basic 登录。可加 `download=1` 下载 `scheduling-readonly.json`。

顶层字段为 `version`、`generatedAt`、`timeZone` 和 `schedules`。`schedules` 以拍摄日期为键，值为项目数组。项目只提供 `id`、`name`、`type`、`status`、`startTime`、`location`、`platforms`、`orientations` 和 `people`，其中 `people` 是包含 `role` 和 `name` 的数组。

在 `/ai/guide` 可复制提示词和 curl 命令，也可直接查看或下载 JSON。`/ai` 可作为指南入口，已有的 `/ai` 看板地址优先保留原用途。

---

## 设置

### GET /api/settings

获取设置。无需认证。

**响应：**
```json
{
  "commonLocations": ["棚A", "棚B", "外景"],
  "projectTemplates": [
    {
      "id": "tpl_abc123",
      "name": "直播模板",
      "defaults": {
        "type": "直播",
        "location": "直播间"
      }
    }
  ],
  "roleCategories": [
    { "key": "director", "label": "导演", "type": "checkbox", "optionsKey": "commonDirector" }
  ],
  "webhook": {
    "enabled": false,
    "platform": "custom",
    "url": "",
    "dailyTemplate": "",
    "weeklyTemplate": ""
  }
}
```

### POST /api/settings

保存设置。需要编辑密码。

**请求体：** 与 GET 响应结构相同（部分更新，`access`、`webhook`、`apiReadOnly` 不在此接口修改）。GET 返回 `settingsRevision`，新客户端保存时以 `expectedRevision` 传入；事务内发现版本变化返回 `409 SETTINGS_CONFLICT`，不覆盖其他人的设置。旧调用不传版本仍兼容。

**响应：**
```json
{ "message": "设置已保存" }
```

### GET /api/settings/access

获取访问控制设置。需要管理员密码。

**响应：**
```json
{
  "editPasswordEnabled": true,
  "shareEnabled": false,
  "shareToken": "",
  "shareUrl": ""
}
```

### POST /api/settings/access

部分更新访问控制设置。需要管理员密码。未提交字段保持原值；空的 `editPassword` 不会清除现有密码。

**保存分享设置：**
```json
{
  "shareEnabled": true,
  "sharePath": "canbox",
  "shareToken": "my-token"
}
```

`shareToken` 可以为空字符串，表示公开只读访问。设置新的编辑密码时仅提交
`{ "editPassword": "new-password" }`；清除编辑密码必须明确提交
`{ "clearEditPassword": true }`。

**响应：**
```json
{
  "message": "访问控制已保存",
  "access": {
    "editPasswordEnabled": true,
    "shareEnabled": true,
    "shareToken": "my-token",
    "shareUrl": "http://localhost:3000/notice?token=my-token"
  }
}
```

### GET /api/settings/templates

获取项目模板列表。无需认证。

**响应：**
```json
[
  {
    "id": "tpl_abc123",
    "name": "直播模板",
    "defaults": {
      "type": "直播",
      "location": "直播间",
      "director": ""
    }
  }
]
```

### POST /api/settings/templates

创建或更新模板。需要编辑密码。

**请求体：**
```json
{
  "id": "tpl_abc123",
  "name": "直播模板",
  "defaults": {
    "type": "直播",
    "location": "直播间"
  }
}
```

- 包含 `id` 时更新已有模板
- 不含 `id` 时创建新模板

**响应：**
```json
{
  "message": "模板已保存",
  "template": {
    "id": "tpl_abc123",
    "name": "直播模板",
    "defaults": { "type": "直播", "location": "直播间" }
  }
}
```

### DELETE /api/settings/templates/:id

删除模板。需要编辑密码。

**响应：**
```json
{ "message": "模板已删除" }
```

**错误：** `404` — 模板不存在

---

## 备份

### POST /api/backup

创建带 SHA-256 清单的完整备份。需要管理员密码。

**响应：**
```json
{
  "message": "备份成功",
  "backupPath": "/backups/backup_2026-08-29_10-30-00/backup.json",
  "backups": []
}
```

### GET /api/backups

获取备份列表。需要管理员密码。

未完成写入的临时备份目录不进入列表。备份名称含随机后缀，避免同秒并发覆盖。结果还含 `kind`（backup/recovery/database/json-migration）、`valid` 和错误说明；损坏备份的项目数为 null。升级前数据库与 JSON 原件以隔离副本读取，不修改原始文件。普通保留策略只清理有效普通备份，保留恢复点、迁移快照和损坏原件。

**响应：**
```json
[
  {
    "name": "backup_2026-08-29_10-30-00",
    "path": "/backups/backup_2026-08-29_10-30-00/backup.json",
    "time": "2026-08-29T10:30:00.000Z",
    "projectsCount": 15
  }
]
```

### GET /api/backups/status

管理员可查看最近备份/副本/恢复演练状态。状态属于当前进程的运行诊断，重启后重新记录。

### POST /api/backups/verify

管理员提交 `{ "backup": <完整备份文档> }`，在临时 SQLite 中实际恢复并核对内容，不修改当前数据。与仅验证格式的 `/api/backups/inspect` 分开。

可选 `BACKUP_VERIFY_AFTER_CREATE=1` 在每次备份创建后执行演练；`BACKUP_REPLICA_DIR` 配置独立目录副本。副本失败保留主备份，返回 `warning` 并推送 `backupStatus`，不把失败报告成完整成功。

### POST /api/restore

从服务端备份恢复。需要管理员密码；恢复前会自动创建当前数据快照，并在单个 SQLite 事务内完成恢复、计数及内容校验。

**请求体：**
```json
{
  "backupPath": "/backups/backup_2026-08-29_10-30-00/backup.json"
}
```

**响应：**
```json
{
  "message": "恢复成功",
  "summary": {
    "schedulesCount": 12,
    "projectsCount": 28,
    "templatesCount": 3,
    "historyCount": 120
  },
  "warnings": []
}
```

### DELETE /api/backups

删除备份。需要管理员密码。

**请求体：**
```json
{
  "backupPath": "/backups/backup_2026-08-29_10-30-00/backup.json"
}
```

**响应：**
```json
{ "message": "备份已删除" }
```

### GET /api/backups/export

下载当前全部设置、排期和操作历史的备份格式 v2 文档。需要管理员密码；响应包含来源版本、数据 schema 版本、汇总计数和 SHA-256 校验和。

### POST /api/backups/inspect

只校验备份，不写入数据。需要管理员密码。支持 `{ "backup": <完整文档> }` 或 `{ "backupPath": "/backups/<目录>/backup.json" }`；返回来源版本、schema、日期范围、各类计数和缺失内容提示，避免客户端为预览重复拉取全量数据。

```json
{ "backup": { "format": "scheduling-tool-backup", "backupFormatVersion": 2 } }
```

### POST /api/backups/import

导入并原子恢复上传的当前或旧版备份。需要管理员密码，请求体与检查接口相同。旧版备份字段会规范化，无法识别的项目字段保存在 `legacyFields`。未知的日期级字段按原键和值保留。

### 上传本地备份文件

网页按分片上传，临时文件直到确认恢复前独立于业务数据库。每项需要管理员密码。

| 方法 | 路径 | 输入及结果 |
|---|---|---|
| POST | `/api/backups/uploads` | 提交 `{ "size": <文件字节数> }`，返回 `uploadId` 和 `chunkBytes`。 |
| PUT | `/api/backups/uploads/<ID>?offset=<已接收字节数>` | 分片正文使用 `application/octet-stream`。按顺序提交，返回累计 `received`。 |
| POST | `/api/backups/uploads/<ID>/inspect` | 预检上传完整的文件，返回和普通备份预检一致的摘要。旧格式仅校验结构，带校验和的格式也验证内容。 |
| POST | `/api/backups/uploads/<ID>/restore` | 重新确认内容与预检一致后恢复并删除临时副本。另一轮恢复若发生在预检前后，当前上传必须重开。 |
| DELETE | `/api/backups/uploads/<ID>` | 取消并清理临时文件。 |

网页每个文件最多 64 MiB，每片最多 1 MiB，同一实例可保留两次未完成上传。取消、恢复成功或闲置 30 分钟后清理。服务重启后，未确认的上传需要重试。更大的文件可放到服务器归档目录，通过备份中心预检并恢复。已有 `/inspect` 和 `/import` JSON 调用继续使用原有请求大小限制。

### GET /api/backups/:folder/:file

下载备份文件。需要管理员密码。

**路径参数：**

| 参数 | 说明 |
|------|------|
| `folder` | 备份文件夹名 |
| `file` | 固定为 `backup.json` |

**响应：** 完整文档（JSON）。对于数据库升级快照，服务端复制到临时目录后转换为完整备份；JSON 迁移快照从保留原件读取。请求仅限备份根目录内的固定虚拟路径，越界符号链接会被拒绝。

### GET /api/admin/snapshot

获取当前数据快照。需要管理员密码。

**响应：**
```json
{
  "schedulesCount": 12,
  "projectsCount": 28,
  "templatesCount": 3
}
```

### POST /api/verify-password

验证密码。无需认证（用于登录验证）。

**请求体：**
```json
{ "password": "admin123" }
```

**响应：**
```json
{ "valid": true }
```

---

## 日历订阅

`GET /api/calendar` 返回 iCalendar 文本。可以用 `weeks=4` 指定从当天开始的周数，或同时传入 `start`、`end`（`YYYY-MM-DD`，含首尾）。项目 UID、原有墙上时间及跨午夜的结束日期保持兼容，描述通过统一岗位定义包含自定义岗位和出镜人员。文本换行、分隔符和 UTF-8 折行遵循 [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html)。

## Webhook

钉钉、飞书和企业微信需要同时收到成功 HTTP 状态及成功业务回执。自定义接收端使用 HTTP 2xx 作为成功判据。平台拒收、无有效回执、HTTP 失败和超时均返回 502。回复包含可用的 `statusCode`、`providerCode`，正文和私密地址不随错误透出。

### POST /api/webhook/test

测试 Webhook 推送。需要管理员密码。

**响应：**
```json
{ "message": "测试成功，Webhook 连通正常", "statusCode": 200 }
```

### POST /api/webhook/push/daily

推送日通告。需要管理员密码。

**请求体：**
```json
{ "date": "2026-06-20" }
```

**响应：**
```json
{ "message": "日通告推送成功", "statusCode": 200 }
```

### POST /api/webhook/push/weekly

推送周通告。需要管理员密码。

**请求体：**
```json
{
  "startDate": "2026-06-16",
  "endDate": "2026-06-22"
}
```

**响应：**
```json
{ "message": "周通告推送成功", "statusCode": 200 }
```

### GET /api/webhook/templates

获取 Webhook 模板预设。需要管理员密码。

**响应：**
```json
{
  "daily": [
    { "name": "标准详细版", "template": "..." },
    { "name": "紧凑卡片版", "template": "..." }
  ],
  "weekly": [
    { "name": "标准详细版", "template": "..." },
    { "name": "紧凑日历版", "template": "..." }
  ]
}
```

---

## SSE 实时推送

### GET /events

Server-Sent Events 端点，用于实时数据同步。无需认证。

**Content-Type:** `text/event-stream`

**事件类型：**

| type | 说明 | 数据 |
|------|------|------|
| `scheduleUpdate` | 排期更新 | `{ type, date, projects }` |
| `scheduleDelete` | 排期删除 | `{ type, date }` |
| `settingsUpdate` | 设置更新 | `{ type, settings }` |
| `templateUpdate` | 模板更新 | `{ type, templates }` |
| `heartbeat` | 心跳 | `{ type: "heartbeat" }` |

**连接方式：**
```javascript
const eventSource = new EventSource('/events');
eventSource.onmessage = (event) => {
  const data = JSON.parse(event.data);
  // 处理事件
};
```

---

## 错误响应格式

所有错误返回统一格式：

```json
{
  "message": "错误描述"
}
```

**常见状态码：**

| 状态码 | 说明 |
|--------|------|
| 200 | 成功 |
| 400 | 请求参数错误 |
| 401 | 认证失败（密码错误） |
| 404 | 资源不存在 |
| 429 | 请求过于频繁（限流） |
| 500 | 服务器内部错误 |

## 恢复代次与历史兼容

API 响应带 `X-Data-Epoch`。新客户端将其以 `x-data-epoch` 附在排期写入请求上，恢复成功后旧代次返回 `409 DATA_RESTORED`，恢复期间的写入返回 `423 RESTORE_IN_PROGRESS`。旧客户端不带代次仍兼容。客户端收到恢复事件清空旧撤销并使已打开的旧草稿失效；草稿可查看，但不能覆盖新恢复的数据。

完整备份格式继续为 2、逻辑数据 schema 为 3。旧版业务导出若未包含历史或部分访问/Webhook 私密字段，恢复时保留目标当前对应数据并返回警告；无法恢复来源文件从未包含的信息。明确的空排期可以恢复，无关或损坏 JSON 会被拒绝。未知设置、模板、项目与操作历史扩展保留；恢复导入的历史不参与后续新操作的自动清理。
