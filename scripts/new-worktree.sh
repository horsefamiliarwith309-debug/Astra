#!/usr/bin/env bash
set -euo pipefail

script_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
git_dir="$(git -C "$script_root" rev-parse --path-format=absolute --git-common-dir)"
repo_root="$(cd "$git_dir/.." && pwd)"
worktree_root="${ASTRA_DESKTOP_WORKTREES:-$(dirname "$repo_root")/astra-desktop-worktrees}"
branch="${1:-}"
install_deps="${2:-}"

if [[ -z "$branch" ]]; then
  echo "用法: $0 <feat|fix|chore|docs|refactor|test>/<short-name> [--install]" >&2
  exit 2
fi

if [[ ! "$branch" =~ ^(feat|fix|chore|docs|refactor|test)/[a-z0-9][a-z0-9._-]*$ ]]; then
  echo "分支名必须使用小写英文、数字、点、下划线或连字符，例如 feat/interjection-ui。" >&2
  exit 2
fi

if [[ "$install_deps" != "" && "$install_deps" != "--install" ]]; then
  echo "未知参数: $install_deps" >&2
  exit 2
fi

if ! git -C "$repo_root" show-ref --verify --quiet refs/heads/main; then
  echo "main 分支不存在，请先建立基线提交。" >&2
  exit 1
fi

if git -C "$repo_root" show-ref --verify --quiet "refs/heads/$branch"; then
  echo "分支已存在: $branch" >&2
  exit 1
fi

worktree_path="$worktree_root/$branch"
if [[ -e "$worktree_path" ]]; then
  echo "worktree 路径已存在: $worktree_path" >&2
  exit 1
fi

mkdir -p "$worktree_root"
git -C "$repo_root" worktree add -b "$branch" "$worktree_path" main

echo
echo "worktree: $worktree_path"
echo "branch:   $branch"

if [[ "$install_deps" == "--install" ]]; then
  echo
  echo "正在安装独立依赖..."
  (cd "$worktree_path" && pnpm install --frozen-lockfile)
else
  echo
  echo "下一步:"
  echo "  cd \"$worktree_path\""
  echo "  pnpm install --frozen-lockfile"
fi
