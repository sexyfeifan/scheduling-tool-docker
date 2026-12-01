# Scheduling Tool 架构说明

## 运行结构

- `client/index.html` 为编辑入口，`client/readonly.html` 为独立分享入口。
- `client/js/main.js` 与 `readonly.js` 负责各自页面编排，`client/js/modules/` 提供人员视图、流程编辑、全景时间轴、导出和冲突处理等模块。
- `shared/` 由浏览器与服务端复用人员和制作流程规则，旧字段与未知流程扩展持续保留。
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
- `npm run version:check`：源码版本一致性及已发布镜像标记检查；默认 Compose 保持已发布标签。
- `npm test`：API、迁移、权限和备份恢复回归测试。
- `scripts/release-check.sh`：依赖审计、上述静态检查与上海/UTC 双时区测试。
- `npm run test:browser`：隔离数据下桌面/手机浏览器流程；CI 执行，不能用单元测试代替。
- 镜像仅经显式手动发布；版本镜像通过两种架构的就绪检查后才更新 latest。

## 数据和导出边界

- 整日修改使用调用方修改前快照进行乐观锁校验，多日期复制一次事务提交，项目移动/修改依赖稳定 ID。
- 只读页不提供任何编辑控件，写接口仍由服务端权限校验；可选工作区密码默认关闭，不改变既有分享策略。
- 图片捕获展开内部滚动表格，等待字体与图标完成，按画布边长、像素预算与最多 40 张限制分段。
- 备份完成同步和校验后才原子发布，隔离恢复演练不写入现有工作区；独立副本是可选目录配置。

未运行的旧重构模块不保留在工作区；完整副本归档在 `历史版本/代码归档/`。
