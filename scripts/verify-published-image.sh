#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${1:?请提供镜像仓库}"
VERSION="${2:?请提供版本号}"
INDEX_DIGEST="${3:?请提供镜像索引摘要}"
REVISION="${4:?请提供源码提交}"
PLATFORMS="${SMOKE_PLATFORMS:-linux/amd64,linux/arm64}"
PUSH_LATEST="${PUSH_LATEST:-0}"

if [[ ! "$INDEX_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo '镜像索引摘要无效' >&2
  exit 1
fi
if [[ "$PUSH_LATEST" == 1 && ( ",$PLATFORMS," != *,linux/amd64,* || ",$PLATFORMS," != *,linux/arm64,* ) ]]; then
  echo '更新 latest 之前必须同时核验 AMD64 和 ARM64' >&2
  exit 1
fi

verify_tag() {
  local tagged_digest
  tagged_digest="$(docker buildx imagetools inspect "${IMAGE}:${VERSION}" --format '{{.Manifest.Digest}}')"
  if [[ "$tagged_digest" != "$INDEX_DIGEST" ]]; then
    echo "版本标签摘要不一致: ${IMAGE}:${VERSION}" >&2
    return 1
  fi
}
verify_tag

MANIFEST="$(mktemp)"
trap 'rm -f "$MANIFEST"' EXIT
docker buildx imagetools inspect "${IMAGE}@${INDEX_DIGEST}" --raw > "$MANIFEST"
for platform in ${PLATFORMS//,/ }; do
  digest="$(node - "$MANIFEST" "$platform" <<'NODE'
const fs = require('node:fs');
const [file, platform] = process.argv.slice(2);
const [os, architecture] = platform.split('/');
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
const matches = (manifest.manifests || []).filter(item =>
  item.platform?.os === os && item.platform?.architecture === architecture);
if (matches.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(matches[0].digest)) {
  throw new Error(`镜像索引内未找到唯一且有效的 ${platform} 摘要`);
}
process.stdout.write(matches[0].digest);
NODE
)"
  remote_image="${IMAGE}@${digest}"
  docker pull --platform "$platform" "$remote_image"
  SMOKE_PLATFORM="$platform" EXPECTED_REVISION="$REVISION" EXPECTED_VERSION="$VERSION" \
    bash "$ROOT_DIR/scripts/smoke-image.sh" "$remote_image"
  SMOKE_PLATFORM="$platform" bash "$ROOT_DIR/scripts/verify-image-compatibility.sh" "$remote_image"
done

verify_tag
if [[ "$PUSH_LATEST" == 1 ]]; then
  docker buildx imagetools create --tag "${IMAGE}:latest" "${IMAGE}@${INDEX_DIGEST}"
  latest_digest="$(docker buildx imagetools inspect "${IMAGE}:latest" --format '{{.Manifest.Digest}}')"
  if [[ "$latest_digest" != "$INDEX_DIGEST" ]]; then
    echo 'latest 未指向已完成验收的摘要' >&2
    exit 1
  fi
fi
echo "镜像与源码验收完成: ${IMAGE}:${VERSION} ${INDEX_DIGEST} (${REVISION})"
