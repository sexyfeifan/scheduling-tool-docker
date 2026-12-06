# 版本管理与数据兼容策略

## 版本规则

- 活跃工作区始终是仓库根目录；历史完整版本和废弃文件统一放入 `历史版本/`。
- 产品版本采用两位小数，从 v3.52 起每次递增 `0.01`。
- `version.json` 是产品版本、npm 版本、数据 schema 与备份格式版本的唯一版本源。
- 每个完成版本必须有独立 Git 提交和同名注解标签，例如 `v3.60`。
- 使用 `node scripts/set-version.mjs 3.60` 统一更新版本，不手工修改多个版本文件。

## 数据兼容承诺

- `data/` 与 `backups/` 永远不进入镜像，也不因应用升级而删除。
- 任何 SQLite schema 迁移在执行前，都会在 `backups/before_migration_*` 创建数据库快照。
- 恢复备份前，都会在 `backups/before_restore_*` 保存当前完整数据。
- 当前备份格式包含设置、排期、操作历史、计数清单和 SHA-256 校验和。
- 旧版无清单备份仍可导入；旧项目未知字段保存在 `legacyFields`，不会静默丢弃。
- 恢复在单个 SQLite 事务中执行，恢复后的设置、日期、项目、模板和历史计数必须与备份清单一致。

## 发布流程

1. 确认工作区只包含目标版本变更。
2. 执行 `node scripts/set-version.mjs <版本>`。
3. 执行 `./scripts/release-check.sh`。
4. 用 `node scripts/verify-backups.mjs <备份文件或目录>` 做真实恢复演练。
5. 提交并创建注解标签。
6. 验收完成后，将同一提交和版本注解标签同步推送到 GitHub（`origin`）与 Forgejo（`forgejo`）；两端不可出现同号异码。
7. 正式发布时，先构建和运行本地镜像，再推送 Docker Hub 的 AMD64/ARM64 多架构版本镜像；两种架构均通过远端验证后再更新 `latest`。
8. 检查两个代码仓库的提交/标签，以及 Docker Hub manifest、镜像摘要、健康检查和就绪检查，记录每个目标的实际结果。部分失败时如实记录并补齐，不报告三端已同步。

用户明确要求“先不上传镜像”时，仅同步两个代码仓库，保留 `publishedVersion` 与默认 Compose 的已发布标签。v3.81 已于 2026-12-06 获得镜像上传授权并完成双架构发布，默认部署现为 3.81。

提交并创建注解标签后，执行 `bash scripts/sync-code-remotes.sh` 同步两个代码仓库；`--verify-only` 只核对远端分支和标签对象。脚本不强推、不合并 main，任一目标失败即返回失败。本地镜像发布脚本在上传前也会执行这一步。

发布完成后可追加单独的发布记录提交，更新 `publishedVersion`、Compose 和说明文档；版本标签仍指向实际构建的代码提交，不移动已发布标签。此类记录提交也应同步两个代码仓库，并分别核对分支与原版本标签。

本项目 Forgejo 远端使用 `https://forgejo.iamfeifan.net:8443/sexyfeifan/scheduling-tool-docker.git`。Git 通过 macOS 钥匙串读取仅限本仓库读写的专用令牌，本地凭据配置启用 `useHttpPath`，按仓库路径匹配。令牌不写入 Git URL、脚本、文档或明文配置；旧的初始密码文件不再用于本项目同步。

运行 `node scripts/verify-release-compatibility.mjs` 可从本地 v3.72/v3.80 标签提取真实旧版本代码，以虚构项目生成已填充数据库和备份，在隔离目录验证升级及恢复，不读取生产业务数据。需要为 Node.js 22 安装依赖并具有对应历史标签。

## 回退

应用回退只需切换 Docker 镜像标签，并继续挂载原有 `data/` 与 `backups/`。如果旧应用无法读取新 schema，应先从对应版本升级前自动快照恢复到临时目录，核对数据后再切换生产挂载；不要直接覆盖唯一一份生产数据。
