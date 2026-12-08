# 罐头场通告排期 Docker 部署指南

应用使用 SQLite。把排期数据库和备份分别挂载到宿主机目录，升级容器时保留原路径。发布镜像支持 AMD64 和 ARM64，需要 Docker Engine 及 Docker Compose v2。使用仓库随已发布版本提供的 [Compose 配置](docker-compose.yml)。

## 全新部署

1. 创建专用目录，放入已发布版本的 `docker-compose.yml` 和 `.env.example`。确认 Compose 内的镜像是已发布的版本号。
2. 在该目录创建 `data`、`backups`。将 `.env.example` 复制为 `.env`，填入独立的管理员密码（至少 12 字符），并限制文件权限。
3. 检查配置并启动。以下命令假定当前目录是本次部署专用目录。

   ```bash
   mkdir -p data backups
   cp -n .env.example .env
   chmod 600 .env
   # 编辑 .env，替换 BACKUP_PASSWORD 示例值后再执行以下命令。
   docker compose config --quiet
   docker compose pull
   docker compose up -d --wait
   curl --fail --silent --show-error http://127.0.0.1:3000/api/ready
   ```

4. 从浏览器打开 `http://localhost:3000` 或你的 HTTPS 反向代理入口。在「管理员设置 → 备份与恢复」创建一份完整备份并查看预览。

`WORKSPACE_PASSWORD` 用于可选的工作区登录，`BACKUP_PASSWORD` 用于管理备份和设置。AI 读取指南使用工作区权限。已有只读看板继续沿用原路径和令牌。公网访问时使用 HTTPS，并核对工作区和已启用看板的可见范围。

启用备份副本时，在 Compose 中额外挂载独立存储，例如 `/mnt/separate-storage/schedule-backups:/app/backup-replica`，然后设置 `BACKUP_REPLICA_DIR=/app/backup-replica`。确认容器确实可以写入该存储，并在备份诊断中查看副本结果。`BACKUP_VERIFY_AFTER_CREATE=1` 会在每次备份后使用临时库试恢复一次。

## 飞牛 OS 和其他 NAS

在飞牛「Docker → Compose」中创建或打开项目，使用同一份 Compose 配置。需保留以下项目设置。

| 设置 | 新部署 | 已有飞牛安装 |
|---|---|---|
| 端口 | 默认 `3000:3000` | 使用原映射，例如 `13000:3000` |
| 运行用户 | `"0:0"` | 使用已有配置，兼容旧版创建的目录 |
| 数据挂载 | `./data:/app/data` | 保留实际包含原 `app.db` 的宿主目录 |
| 备份挂载 | `./backups:/app/backups` | 保留实际包含原备份的宿主目录 |
| 密码与代理 | 按新部署配置 | 保留已有环境值、域名和代理设置 |

NAS 界面的相对路径以其 Compose 项目目录为基准。改端口后从宿主机验证时使用映射后的端口，例如 `http://127.0.0.1:13000/api/ready`。通过反向代理访问时用实际 HTTPS 域名。Synology Container Manager 和 QNAP Container Station 同样可以使用 Compose 项目；路径按各自宿主机调整。

## 升级和回退

1. 记下旧镜像的准确版本、Compose 文件、端口和数据路径。用管理员备份下载完整 JSON，在独立目录或独立测试实例做预检及恢复演练。
2. 拉取目标版本后安排短暂停服。在写入已停止时复制完整的原数据目录和配置（包括 SQLite 辅助文件和 `.env`），把副本留在独立位置。可以用平台提供的 SQLite 一致性备份替代停服复制。运行中的单个 `app.db` 文件不能作为完整物理副本。
3. 将 Compose 的镜像标签改为要升级的版本，保留原挂载。执行 `docker compose up -d --wait` 重建容器；飞牛界面可在已停止的项目中更新镜像版本后重新构建。启动发现已有 SQLite 需要迁移时会先生成物理恢复点。
4. 核对公开版本和就绪状态，在管理员备份预览中对照升级前后原项目、日期、模板和历史。重新打开一张已有人员分工与投放渠道的卡进行只读核对。需要核对历史制作流程字段时，对比升级前后导出的完整备份。
5. 如需回退，先停止新版，保留新版数据副本及停服前的新写入。用旧镜像和升级前的完整物理副本在隔离项目启动并核对，再切回服务。避免拿已经迁移的库直接启动旧镜像。

## 从旧备份恢复

上线前先在独立 Compose 项目、独立端口和空数据目录恢复。将网页导出的 JSON 在「管理员设置 → 备份与恢复」上传预检，或选择服务器已有归档。核对日期、项目、模板、历史、校验结果和兼容警告，再确认恢复。恢复操作会为目标先保存恢复前快照。旧备份未收录的历史或私密设置会在预检中提示，恢复时可沿用目标现有对应内容。

线上确认恢复前，先暂停业务写入。恢复后重新导出一次完整备份，比较业务字段和原有记录。若 Docker 默认端口冲突，隔离项目除了新端口也需改用不同容器名，避免与线上容器同名。

## 自行构建与诊断

用完整仓库（包含 `server`、`client`、`shared`、版本文件和 Dockerfile）在开发卷构建和验证。

```bash
docker compose -f docker-compose.dev.yml up -d --build --wait
curl --fail --silent --show-error http://127.0.0.1:3103/api/ready
```

就绪失败时用 `docker compose ps`、`docker compose logs --tail 80` 查启动状态。权限错误先核对实际挂载和容器用户；出现空排期先核对是否误挂了全新的 `data` 目录。备份、副本、恢复演练和数据库检查详见管理员诊断。
