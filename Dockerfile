# ── 阶段 1: 安装依赖 ──
FROM node:22-alpine AS deps

WORKDIR /app/server

COPY server/package*.json ./

RUN apk add --no-cache python3 make g++ && \
    npm ci --omit=dev && \
    apk del python3 make g++

# ── 阶段 2: 前端静态资源 ──
FROM node:22-alpine AS frontend

WORKDIR /client

# 前端为纯静态文件，无需构建
COPY client/ ./

# ── 阶段 3: 最终镜像 ──
FROM node:22-alpine

ARG BUILD_DATE
ARG APP_VERSION
ARG VCS_REF
ENV BUILD_DATE=${BUILD_DATE}

LABEL org.opencontainers.image.title="Scheduling Tool" \
      org.opencontainers.image.description="罐头场通告排期系统" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.source="https://github.com/sexyfeifan/Scheduling-Tool-Docker" \
      org.opencontainers.image.licenses="MIT"

RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/bin/npm \
           /usr/local/bin/npx

WORKDIR /app/server

ENV DATA_DIR=/app/data
ENV BACKUP_DIR=/app/backups
ENV TMPDIR=/app/data/.tmp
ENV NODE_ENV=production

# 从依赖阶段复制 node_modules
COPY --from=deps /app/server/node_modules ./node_modules

# 复制后端应用代码
COPY server/ ./

# 保留与本地一致的目录结构，配置和备份格式均从仓库根版本源读取。
COPY version.json ../version.json
COPY shared/ ../shared/

# 复制前端静态文件
COPY --from=frontend /client/ ../client/

# 创建数据目录和备份目录。为兼容旧版本以 root 创建的宿主机挂载目录，
# v3.62 起恢复使用 root 运行；生产部署仍应限制容器 capabilities 与宿主机目录范围。
RUN mkdir -p ../data ../data/.tmp ../backups

USER root

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "server.js"]
