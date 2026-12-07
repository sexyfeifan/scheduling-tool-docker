#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE_NAME="${IMAGE_NAME:-scheduling-tool}"
DOCKERHUB_NAMESPACE="${DOCKERHUB_NAMESPACE:-}"
VERSION="${VERSION:-}"
PLATFORMS="${PLATFORMS:-linux/amd64,linux/arm64}"
PUSH_LATEST="${PUSH_LATEST:-1}"
BUILDER_NAME="${BUILDER_NAME:-scheduling-tool-multiarch}"
EXPECTED_VERSION="$(node -p 'require(process.argv[1]).productVersion' "${ROOT_DIR}/version.json")"
RESUME_DIGEST="${RESUME_DIGEST:-}"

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

if [[ -n "$RESUME_DIGEST" && ! "$RESUME_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo 'RESUME_DIGEST 必须是已上传版本的 SHA-256 镜像索引摘要' >&2
  exit 1
fi

node "${ROOT_DIR}/scripts/check-version.mjs"
bash "${ROOT_DIR}/scripts/release-check.sh"
(cd "${ROOT_DIR}/server" && npm run test:browser)
BUILD_COMMIT="$(node "${ROOT_DIR}/scripts/verify-release-source.mjs" --print-commit)"
FULL_IMAGE="${DOCKERHUB_NAMESPACE}/${IMAGE_NAME}"
verify_published() {
  SMOKE_PLATFORMS="$PLATFORMS" PUSH_LATEST="$PUSH_LATEST" \
    bash "${ROOT_DIR}/scripts/verify-published-image.sh" "${FULL_IMAGE}" "${VERSION}" "$1" "${BUILD_COMMIT}"
}
if [[ -n "$RESUME_DIGEST" ]]; then
  bash "${ROOT_DIR}/scripts/sync-code-remotes.sh" --verify-only
  verify_published "$RESUME_DIGEST"
  exit 0
fi

BUILD_ROOT="$(mktemp -d)"
trap 'rm -rf "$BUILD_ROOT"' EXIT
git -C "$ROOT_DIR" archive "$BUILD_COMMIT" | tar -x -C "$BUILD_ROOT"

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

bash "${ROOT_DIR}/scripts/sync-code-remotes.sh"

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
  --metadata-file "$BUILD_ROOT/build-metadata.json" \
  "${TAGS[@]}" \
  --push \
  "${BUILD_ROOT}"

# 输出可续验的镜像索引摘要，回拉每个不可变架构镜像后再提升 latest。
INDEX_DIGEST="$(node -p 'require(process.argv[1])["containerimage.digest"]' "$BUILD_ROOT/build-metadata.json")"
echo "已上传 ${FULL_IMAGE}:${VERSION}；续验摘要 ${INDEX_DIGEST}"
verify_published "$INDEX_DIGEST"
