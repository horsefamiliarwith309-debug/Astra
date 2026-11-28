---
name: astra-desktop-worktree
description: Astra Desktop 项目所有修改的强制 Git worktree 工作流。Use whenever changing source, tests, scripts, configuration, documentation, Skills, packaging, or running parallel tasks in the Astra Desktop repository; covers isolated branch creation, dependency installation, validation, commit, merge, and safe cleanup.
---

# Astra Desktop Worktree 工作流

## 强制要求

- 所有修改必须在独立 Git worktree 和任务分支中进行，包括代码、测试、脚本、配置、文档、Skill 和打包配置。
- 不得直接在 `main` 工作区编辑功能或做实验。
- 每个并行对话、每个独立任务使用不同分支和 worktree。
- `main` 只保存已经验证并合入的稳定状态。

## 1. 创建任务工作区

从主仓库或任意已链接 worktree 执行：

```sh
./scripts/new-worktree.sh <type>/<short-name> --install
```

分支类型只使用 `feat/`、`fix/`、`chore/`、`docs/`、`refactor/`、`test/`，短名使用小写英文、数字、点、下划线或连字符。

不使用 `--install` 时，进入输出目录后手动执行：

```sh
pnpm install --frozen-lockfile
```

默认 worktree 位于主仓库同级的 `astra-desktop-worktrees/`，可用 `ASTRA_DESKTOP_WORKTREES` 覆盖。

## 2. 编辑前检查

```sh
git branch --show-current
git status --short
```

确认当前分支不是 `main`，工作区只包含本任务改动。一个 worktree 不混合多个无关任务。

## 3. 验证

常规检查：

```sh
./scripts/check-worktree.sh
```

该脚本运行类型检查、测试和生产构建。修改 React/Ant Design 界面时，另对变更文件运行锁定版本的 `antd lint`；需要分发时再运行 `pnpm dist`。

验证失败时在当前 worktree 修复，不要切回 `main` 绕过问题。

## 4. 提交

只暂存本任务文件，检查 `git status --short` 和 `git diff --cached --check` 后提交。提交信息说明目的，不提交凭据、登录态、私有运行数据、生成物或大型安装包。

## 5. 合入 main

先确认主仓库工作区干净：

```sh
cd "/Users/wyccc/Documents/ChatGPT/A to A/desktop"
git status --short
git merge --no-ff <type>/<short-name>
```

合并后重新运行：

```sh
pnpm typecheck
pnpm test
pnpm build
```

`check-worktree.sh` 故意拒绝在 `main` 运行，因此主仓库使用上述三条命令。

## 6. 清理

仍在测试设计、开发或验收中的任务可以保留自己的 worktree、测试实例、展开应用和独立运行目录，但必须与正式安装及其他任务隔离，并能明确对应到当前任务。

测试设计结束、验收完成、任务合入或放弃时，必须及时清理本任务的测试资产：

1. 先停止本任务启动的 Electron/Astra 测试实例，不得结束其他任务仍在使用的实例或正式应用。
2. 在产生打包副本的对应 worktree 或主仓库执行 `node scripts/cleanup-release.mjs`，删除 `release/mac` 和 `release/mac-arm64` 中的展开应用。该脚本保留 DMG；需要长期使用的应用只保留 `/Applications/Astra Desktop.app` 这一正式入口，不依赖 `release` 中的测试副本。
3. 清理本任务不再需要的临时 `--user-data-dir`、`ASTRA_LOCAL_STATE_ROOT` 和测试输出；仍需复核的证据先归档。只清理本任务创建且已停止使用的目录。
4. 执行 `mdfind "kMDItemFSName == 'Astra Desktop.app'"` 核对同名入口。结果只能包含正式安装副本和明确仍在测试设计或验收中的副本；发现已结束测试的副本时先定位归属并清理，不得直接批量删除。

完成上述测试资产清理，且分支已合入、worktree 干净时，再执行：

```sh
./scripts/remove-worktree.sh <type>/<short-name>
```

脚本拒绝删除主工作区、有未提交或未跟踪改动的 worktree、未合入 `main` 的分支。不得使用 `git clean`、`git reset --hard`、强制删除或绕过保护来处理冲突。

`$CODEX_HOME/worktrees` 下由 Codex 管理的 worktree 不由项目脚本清理。需要继续会话时，先通过 Codex **Hand off → Local** 迁移到固定主仓库，或保留会话并置顶以防自动清理；不得使用 `rm`、`git worktree remove` 或其他脚本绕过这一保护。

## 并行与运行时隔离

- 各 worktree 使用自己的 `node_modules`、`out`、`release`，不得共享或软链接。
- 并行 UI 验收为每个 worktree 设置独立的 `ASTRA_LOCAL_STATE_ROOT` 和 Electron `--user-data-dir`。
- 不得让多个测试实例同时写入默认 `~/Library/Application Support/astra-desktop/`。
- Astra 登录态和模型凭据只由使用者本机管理，不复制到 worktree、日志、截图或提交中。
- Codex 导入始终保持来源只读，不得修改来源应用数据。

## 脚本

- `scripts/new-worktree.sh`：创建分支和 worktree，可选安装依赖。
- `scripts/check-worktree.sh`：在任务分支运行类型检查、测试和构建。
- `scripts/remove-worktree.sh`：安全删除已合入且干净的 worktree 和分支。
