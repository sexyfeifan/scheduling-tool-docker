#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"

if (( NODE_MAJOR < 22 )); then
  echo "发布检查需要 Node.js 22 或更高版本，当前为 $(node -v)" >&2
  exit 1
fi

cd "${ROOT_DIR}/server"
npm run version:check
npm run client:check
npm run lint -- --quiet
npm audit --audit-level=low
TZ=Asia/Shanghai npm test -- --run --reporter=dot
TZ=UTC npm test -- --run --reporter=dot
node ../scripts/verify-release-compatibility.mjs

cd "${ROOT_DIR}"
BACKUP_PASSWORD=release-check-password docker compose config --quiet
git diff --check

echo "发布检查通过"
