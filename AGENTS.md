# Astra Desktop 开发约定

## 仓库边界

- 本目录是独立 Git 仓库，`main` 只保存已验证的稳定状态。
- 父目录 `A to A` 不跟踪本目录；不要在两个仓库之间复制提交或混用分支。
- 功能修改、修复和实验不得直接写在 `main` 工作区。

## 开始一个任务

1. 在主仓库执行：

   ```sh
   ./scripts/new-worktree.sh feat/short-name
   ```

   分支类型使用 `feat/`、`fix/`、`chore/`、`docs/`、`refactor/` 或 `test/`。

2. 切换到脚本输出的 worktree 路径，每个对话或并行任务使用独立 worktree。
3. 在该 worktree 内执行：

   ```sh
   pnpm install --frozen-lockfile
   ```

4. 编辑前确认 `git branch --show-current` 不是 `main`，并检查 `git status --short`。

worktree 默认位于 `~/Documents/ChatGPT/A to A/astra-desktop-worktrees/`，可用 `ASTRA_DESKTOP_WORKTREES` 覆盖。各 worktree 使用自己的 `node_modules`、`out` 和 `release`，不要共享或软链接这些目录。

## 验证与提交

- 常规验证执行 `./scripts/check-worktree.sh`，等价于类型检查、测试和生产构建。
- 修改 React/Ant Design 界面时，另对变更文件执行锁定版本的 `antd lint`。
- 需要分发时再执行 `pnpm dist`；生成的 DMG 不进入 Git。
- 一个 worktree 只处理一个可独立验证的任务，提交信息说明改动目的。
- 合入前确认 `main` 工作区干净，再从主仓库执行 `git merge --no-ff <branch>`，合并后重新运行检查。

## 清理

- 使用 `./scripts/remove-worktree.sh <branch>` 清理已合入 `main` 且工作区干净的 worktree。
- 脚本拒绝删除未合入分支、主工作区或有未提交改动的 worktree。
- 不要用 `git clean`、`git reset --hard` 或强制删除绕过保护。

## 运行时隔离

- 并行 UI 验收必须为每个 worktree 设置独立的 `ASTRA_LOCAL_STATE_ROOT` 和 Electron `--user-data-dir`。
- 不要让多个测试实例同时写入默认的 `~/Library/Application Support/astra-desktop/`。
- Astra 登录态和模型凭据由使用者本机管理，不复制到 worktree、测试截图、日志或提交中。
- 涉及 Codex 导入时继续保持只读来源边界，不得修改来源应用数据。
