# 罐头场通告排期（Scheduling Tool）

面向内容团队和拍摄团队的自托管排期工具。支持日、周、月、人员和全景视图、多人同步、冲突提示、图片和 CSV 导出、iCal 订阅，以及带校验和的完整备份与恢复。

## 镜像与部署

镜像为 `sexyfeifan/scheduling-tool`，支持 `linux/amd64` 和 `linux/arm64`。部署时选用发布记录里的明确版本号，升级时更新 Compose 中的镜像标签。`latest` 跟随已完成双架构验收的发布版本。

使用对应发布版本的 [Docker Compose 配置](https://github.com/sexyfeifan/scheduling-tool-docker/blob/main/docker-compose.yml) 和 [部署指南](https://github.com/sexyfeifan/scheduling-tool-docker/blob/main/DEPLOYMENT_GUIDE.md)。把 `data` 和 `backups` 分别持久挂载到 `/app/data`、`/app/backups`，设置至少 12 字符的 `BACKUP_PASSWORD`，保留 Compose 的运行用户 `0:0` 以兼容旧目录权限。默认访问端口为 3000。

## 升级和恢复

保留原镜像、配置及挂载目录，升级前导出完整 JSON 并保存一致的 SQLite 物理副本。旧版备份可在管理员界面预检后恢复。预览会说明来源文件未保存的历史或设置。版本与就绪状态可通过 `/api/version`、`/api/ready` 查看。

只读分享默认入口为 `/canbox`，在访问控制中启用，分享令牌可选。管理员界面提供历史、备份、副本及恢复演练诊断。
