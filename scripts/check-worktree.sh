#!/usr/bin/env bash
set -euo pipefail

branch="$(git branch --show-current)"

if [[ "$branch" == "main" ]]; then
  echo "请在独立 worktree 分支中运行检查，不要直接修改 main。" >&2
  exit 2
fi

if [[ -z "$branch" ]]; then
  echo "当前处于 detached HEAD，请先创建任务分支。" >&2
  exit 2
fi

echo "分支: $branch"
echo "工作区: $(git rev-parse --show-toplevel)"
echo
echo "未提交改动:"
git status --short
echo
pnpm typecheck
pnpm test
pnpm build
