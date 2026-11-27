#!/usr/bin/env bash
set -euo pipefail

script_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
git_dir="$(git -C "$script_root" rev-parse --path-format=absolute --git-common-dir)"
repo_root="$(cd "$git_dir/.." && pwd)"
codex_worktree_root="${CODEX_HOME:-$HOME/.codex}/worktrees"
if [[ -d "$codex_worktree_root" ]]; then
  codex_worktree_root="$(cd "$codex_worktree_root" && pwd -P)"
fi
branch="${1:-}"

if [[ -z "$branch" ]]; then
  echo "用法: $0 <branch>" >&2
  exit 2
fi

if ! git -C "$repo_root" show-ref --verify --quiet "refs/heads/$branch"; then
  echo "分支不存在: $branch" >&2
  exit 1
fi

worktree_path="$(git -C "$repo_root" worktree list --porcelain | awk -v target="refs/heads/$branch" '
  /^worktree / {
    path = $0
    sub(/^worktree /, "", path)
  }
  $0 == "branch " target {
    print path
    exit
  }
')"

if [[ -z "$worktree_path" ]]; then
  echo "分支没有关联 worktree: $branch" >&2
  exit 1
fi

if [[ "$worktree_path" == "$repo_root" ]]; then
  echo "拒绝删除主工作区。" >&2
  exit 1
fi

case "$worktree_path" in
  "$codex_worktree_root"/*)
    echo "Codex 管理的 worktree 交由 Codex 清理；请先 Hand off 到 Local，或保留并置顶会话: $worktree_path" >&2
    exit 1
    ;;
esac

if [[ -n "$(git -C "$worktree_path" status --porcelain)" ]]; then
  echo "worktree 有未提交或未跟踪改动，拒绝删除: $worktree_path" >&2
  git -C "$worktree_path" status --short >&2
  exit 1
fi

if ! git -C "$repo_root" merge-base --is-ancestor "$branch" main; then
  echo "分支尚未合入 main，拒绝删除: $branch" >&2
  exit 1
fi

git -C "$repo_root" worktree remove "$worktree_path"
git -C "$repo_root" branch -d "$branch"

echo "已删除 worktree 和分支: $branch"
