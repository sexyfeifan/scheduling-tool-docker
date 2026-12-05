#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
VERSION="$(node -p 'require(process.argv[1]).productVersion' "$ROOT_DIR/version.json")"
TAG="v$VERSION"
BRANCH="$(git symbolic-ref --quiet --short HEAD)"
COMMIT="$(git rev-parse HEAD)"
VERIFY_ONLY=0
if [[ "${1:-}" == '--verify-only' ]]; then VERIFY_ONLY=1
elif [[ -n "${1:-}" ]]; then echo '用法: bash scripts/sync-code-remotes.sh [--verify-only]' >&2; exit 1; fi

if [[ -n "$(git status --porcelain)" ]]; then echo '请先提交目标版本变更，再同步两个代码仓库' >&2; exit 1; fi
if [[ "$(git cat-file -t "$TAG")" != 'tag' || "$(git rev-parse "$TAG^{commit}")" != "$COMMIT" ]]; then
  echo '当前提交必须具有对应版本的注解标签' >&2; exit 1
fi
TAG_OBJECT="$(git rev-parse "$TAG")"
for remote in origin forgejo; do git remote get-url "$remote" >/dev/null; done
for remote in origin forgejo; do
  if (( ! VERIFY_ONLY )); then
    git push --atomic "$remote" "HEAD:refs/heads/$BRANCH" "refs/tags/$TAG:refs/tags/$TAG"
  fi
  REMOTE_COMMIT="$(git ls-remote "$remote" "refs/heads/$BRANCH" | cut -f1)"
  REMOTE_TAG="$(git ls-remote "$remote" "refs/tags/$TAG" | cut -f1)"
  if [[ "$REMOTE_COMMIT" != "$COMMIT" || "$REMOTE_TAG" != "$TAG_OBJECT" ]]; then
    echo "$remote 的分支或标签未与本地版本一致，请补齐同步" >&2; exit 1
  fi
  echo "已核验 $remote: $BRANCH $TAG ($COMMIT)"
done
