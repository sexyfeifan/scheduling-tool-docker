# Scheduling Tool 架构说明

## 运行结构

- `client/index.html` 是唯一浏览器页面入口。
- `client/js/main.js` 负责页面编排；`client/js/modules/` 只保留已被入口依赖的模块。
- `server/app.js` 负责 Express 中间件与路由装配，业务接口位于 `server/routes/`。
- `server/services/sqliteStore.js` 是唯一生产数据存储实现；所有数据写入 SQLite。
- `server/services/backupFormat.js` 与 `backupService.js` 负责版本化备份、校验和与原子恢复。
- `version.json` 是产品版本、数据 schema 与备份格式版本的唯一发布来源。

## 数据兼容原则

1. 任何 SQLite 数据迁移先在 `backups/before_migration_*` 生成数据库快照。
2. 任何恢复操作先在 `backups/before_restore_*` 生成当前完整备份。
3. 当前备份必须通过 SHA-256、数量清单和格式版本检查后才能写入。
4. 旧版未知项目字段进入 `legacyFields`，不得静默丢弃。
5. 项目使用稳定全局 ID；名称只作为可编辑显示字段。

## 质量门禁

- `npm run lint`：服务端与已运行前端代码的静态检查。
- `npm run client:check`：入口依赖、孤立模块、页面资源和 PWA 缓存清单检查。
- `npm run version:check`：npm、Docker、PWA、README 与发布版本一致性检查。
- `npm test`：API、迁移、权限和备份恢复回归测试。

未运行的旧重构模块不保留在工作区；完整副本归档在 `历史版本/代码归档/`。
