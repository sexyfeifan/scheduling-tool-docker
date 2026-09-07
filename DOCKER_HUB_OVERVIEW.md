# 罐头场通告排期（Scheduling Tool）

面向内容团队、拍摄团队和工作室的自托管排期工具，提供周/月/人员视图、多人同步、项目模板、冲突检测、统计、iCal、CSV/JSON 导出，以及带校验和的完整备份与原子恢复。

## 镜像

- 仓库：`sexyfeifan/scheduling-tool`
- 架构：`linux/amd64`、`linux/arm64`
- 稳定标签：版本号标签与 `latest`

```bash
docker pull sexyfeifan/scheduling-tool:3.68
```

## Docker Compose

```yaml
services:
  scheduling-tool:
    image: sexyfeifan/scheduling-tool:3.68
    container_name: scheduling-tool
    user: "0:0"
    ports:
      - "3000:3000"
    volumes:
      - ./data:/app/data
      - ./backups:/app/backups
    environment:
      DATA_DIR: /app/data
      BACKUP_DIR: /app/backups
      BACKUP_PASSWORD: ${BACKUP_PASSWORD:?请设置至少12位管理员密码}
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 10s
      retries: 3
```

先在同目录 `.env` 中设置独立强密码：

```dotenv
BACKUP_PASSWORD=replace-with-a-strong-admin-password
```

然后运行 `mkdir -p data backups && docker compose up -d`，访问 `http://localhost:3000`。

v3.62 起明确使用 `root (0:0)` 运行，以直接兼容旧版本创建的挂载目录。请仅挂载
`data/` 和 `backups/` 等应用必需目录，不要向容器暴露宿主机敏感路径。

## 升级与恢复

升级镜像时始终保留 `data/` 和 `backups/` 挂载。数据库迁移与备份恢复前会自动创建快照；当前备份包含设置、排期、操作历史、版本信息、汇总计数与 SHA-256 校验和，并兼容旧版备份导入。

公开健康检查位于 `/api/health`，数据库与存储就绪检查位于 `/api/ready`。详细诊断需要管理员密码访问 `/api/admin/diagnostics`。

在管理后台启用只读分享后，默认可通过 `/canbox` 打开完全独立的只读工作台。它提供日、周、月、人员视图、实时同步、搜索、筛选、打印和图片导出，但不会加载任何编辑或管理入口。分享令牌为可选项：关闭令牌后可直接访问，开启后使用后台生成的完整链接。
