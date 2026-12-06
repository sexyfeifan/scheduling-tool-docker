#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE_NAME="${IMAGE_NAME:-scheduling-tool}"
DOCKERHUB_NAMESPACE="${DOCKERHUB_NAMESPACE:-}"
VERSION="${VERSION:-}"
PLATFORMS="${PLATFORMS:-linux/amd64,linux/arm64}"
PUSH_LATEST="${PUSH_LATEST:-1}"
BUILDER_NAME="${BUILDER_NAME:-scheduling-tool-multiarch}"
EXPECTED_VERSION="$(node -p "require('${ROOT_DIR}/version.json').productVersion")"

if [[ -z "${DOCKERHUB_NAMESPACE}" ]]; then
  echo "DOCKERHUB_NAMESPACE is required"
  exit 1
fi

if [[ -z "${VERSION}" ]]; then
  echo "VERSION is required"
  exit 1
fi

if [[ ! "${VERSION}" =~ ^[0-9]+\.[0-9]{2}$ ]]; then
  echo "VERSION must use two decimal places, for example 3.60"
  exit 1
fi

if [[ "${VERSION}" != "${EXPECTED_VERSION}" ]]; then
  echo "VERSION=${VERSION} does not match version.json=${EXPECTED_VERSION}"
  exit 1
fi

node "${ROOT_DIR}/scripts/check-version.mjs"
bash "${ROOT_DIR}/scripts/release-check.sh"
(cd "${ROOT_DIR}/server" && npm run test:browser)
bash "${ROOT_DIR}/scripts/sync-code-remotes.sh"
BUILD_COMMIT="$(node "${ROOT_DIR}/scripts/verify-release-source.mjs" --print-commit)"
BUILD_ROOT="$(mktemp -d)"
trap 'rm -rf "$BUILD_ROOT"' EXIT
git -C "$ROOT_DIR" archive "$BUILD_COMMIT" | tar -x -C "$BUILD_ROOT"

FULL_IMAGE="${DOCKERHUB_NAMESPACE}/${IMAGE_NAME}"
if docker buildx imagetools inspect "${FULL_IMAGE}:${VERSION}" >"$BUILD_ROOT/registry-check.log" 2>&1; then
  echo '该版本镜像已存在，拒绝覆盖；请核验既有镜像或递增版本号' >&2; exit 1
elif ! grep -Eqi 'manifest unknown|not found|no such manifest' "$BUILD_ROOT/registry-check.log"; then
  cat "$BUILD_ROOT/registry-check.log" >&2; exit 1
fi
rm "$BUILD_ROOT/registry-check.log"

if ! docker buildx inspect "${BUILDER_NAME}" >/dev/null 2>&1; then
  docker buildx create --name "${BUILDER_NAME}" --use
else
  docker buildx use "${BUILDER_NAME}"
fi
docker buildx inspect --bootstrap >/dev/null

# Both architectures pass local readiness and complete restore checks before any upload.
for target_platform in ${PLATFORMS//,/ }; do
  local_image="${FULL_IMAGE}:${VERSION}-local-${target_platform##*/}"
  docker buildx build --platform "$target_platform" --build-arg "APP_VERSION=$VERSION" \
    --build-arg "BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)" --build-arg "VCS_REF=$BUILD_COMMIT" \
    --tag "$local_image" --load "$BUILD_ROOT"
  SMOKE_PLATFORM="$target_platform" EXPECTED_REVISION="$BUILD_COMMIT" EXPECTED_VERSION="$VERSION" bash "$ROOT_DIR/scripts/smoke-image.sh" "$local_image"
  SMOKE_PLATFORM="$target_platform" bash "$ROOT_DIR/scripts/verify-image-compatibility.sh" "$local_image"
done

TAGS=(
  "--tag" "${FULL_IMAGE}:${VERSION}"
)

docker buildx build \
  --platform "${PLATFORMS}" \
  --build-arg "BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --build-arg "APP_VERSION=${VERSION}" \
  --build-arg "VCS_REF=${BUILD_COMMIT}" \
  --provenance=mode=max \
  --sbom=true \
  "${TAGS[@]}" \
  --push \
  "${BUILD_ROOT}"

# 回拉不可变架构摘要验证，成功后才提升 latest。
INDEX_DIGEST="$(docker buildx imagetools inspect "${FULL_IMAGE}:${VERSION}" --format '{{.Manifest.Digest}}')"
docker buildx imagetools inspect "${FULL_IMAGE}@${INDEX_DIGEST}" --raw > "$BUILD_ROOT/manifest.json"
for target_platform in ${PLATFORMS//,/ }; do
  target_digest="$(node -e 'const fs=require("fs"); const [file,platform]=process.argv.slice(1); const [os,architecture]=platform.split("/"); const manifest=JSON.parse(fs.readFileSync(file)); const item=manifest.manifests.find(item=>item.platform.os===os&&item.platform.architecture===architecture);if(!item)process.exit(1);process.stdout.write(item.digest)' "$BUILD_ROOT/manifest.json" "$target_platform")"
  remote_image="${FULL_IMAGE}@${target_digest}"
  docker pull --platform "$target_platform" "$remote_image"
  SMOKE_PLATFORM="$target_platform" EXPECTED_REVISION="$BUILD_COMMIT" EXPECTED_VERSION="$VERSION" bash "$ROOT_DIR/scripts/smoke-image.sh" "$remote_image"
  SMOKE_PLATFORM="$target_platform" bash "$ROOT_DIR/scripts/verify-image-compatibility.sh" "$remote_image"
done
if [[ "${PUSH_LATEST}" == "1" ]]; then
  docker buildx imagetools create --tag "${FULL_IMAGE}:latest" "${FULL_IMAGE}@${INDEX_DIGEST}"
fi
echo "镜像与源码验收完成: ${FULL_IMAGE}:${VERSION} ${INDEX_DIGEST} (${BUILD_COMMIT})"
