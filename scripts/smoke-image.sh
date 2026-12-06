#!/usr/bin/env bash
set -euo pipefail
IMAGE="${1:?请提供待验证镜像}"
SMOKE_CONTAINER="scheduling-image-smoke-$$"
SMOKE_PLATFORM="${SMOKE_PLATFORM:-linux/amd64}"
cleanup() { docker rm -f "${SMOKE_CONTAINER}" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run --rm -d --platform "${SMOKE_PLATFORM}" --name "${SMOKE_CONTAINER}" \
  -e BACKUP_PASSWORD=isolated-smoke-test-password "${IMAGE}" >/dev/null
if [[ -n "${EXPECTED_REVISION:-}" ]]; then
  [[ "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$SMOKE_CONTAINER")" == "$EXPECTED_REVISION" ]] || { echo '镜像源码提交不一致' >&2; exit 1; }
fi
for attempt in {1..40}; do
  if docker exec -e EXPECTED_VERSION="${EXPECTED_VERSION:-}" "${SMOKE_CONTAINER}" node -e "fetch('http://127.0.0.1:3000/api/ready').then(async r=>{const b=await r.json();if(!r.ok||b.version!==require('../version.json').productVersion||(process.env.EXPECTED_VERSION&&b.version!==process.env.EXPECTED_VERSION)||process.getuid()!==0)process.exit(1)}).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    echo "镜像就绪验证通过: ${IMAGE} (${SMOKE_PLATFORM})"
    exit 0
  fi
  sleep 1
done
docker logs --tail 20 "${SMOKE_CONTAINER}"
echo '镜像未通过就绪检查' >&2
exit 1
