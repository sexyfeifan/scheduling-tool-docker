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

FULL_IMAGE="${DOCKERHUB_NAMESPACE}/${IMAGE_NAME}"

if ! docker buildx inspect "${BUILDER_NAME}" >/dev/null 2>&1; then
  docker buildx create --name "${BUILDER_NAME}" --use
else
  docker buildx use "${BUILDER_NAME}"
fi
docker buildx inspect --bootstrap >/dev/null

TAGS=(
  "--tag" "${FULL_IMAGE}:${VERSION}"
)

docker buildx build \
  --platform "${PLATFORMS}" \
  --build-arg "BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --build-arg "APP_VERSION=${VERSION}" \
  --provenance=mode=max \
  --sbom=true \
  "${TAGS[@]}" \
  --push \
  "${ROOT_DIR}"

# 版本镜像先上传并验证，成功后才提升 latest。
for target_platform in ${PLATFORMS//,/ }; do
  docker pull --platform "${target_platform}" "${FULL_IMAGE}:${VERSION}"
  SMOKE_PLATFORM="${target_platform}" bash "${ROOT_DIR}/scripts/smoke-image.sh" "${FULL_IMAGE}:${VERSION}"
done
if [[ "${PUSH_LATEST}" == "1" ]]; then
  docker buildx imagetools create --tag "${FULL_IMAGE}:latest" "${FULL_IMAGE}:${VERSION}"
fi
