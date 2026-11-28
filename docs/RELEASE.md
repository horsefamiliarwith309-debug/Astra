# Astra Desktop 本地发布与更新

本仓库没有配置远程更新服务器。当前自动化范围是基于本地源码完成构建、打包、安装和运行核验，不提供云端后台自动更新。

## 一键同步到安装版

```sh
pnpm release:sync
```

默认流程：

1. 要求 Git 工作区干净并记录完整提交。
2. 运行 `pnpm typecheck` 和 `pnpm test`。
3. 重新构建 renderer、preload 和 main。
4. 使用 worktree 自己安装的 Electron，只打包当前 Mac 架构的 DMG。
5. 生成 `release/release-manifest.json`，记录版本、提交、构建时间、DMG 大小与 SHA-256，以及应用 `app.asar` 的 SHA-256。
6. 正常退出旧应用，将旧包移动到 `$TMPDIR/astra-desktop-release-backups/`。
7. 安装到 `/Applications/Astra Desktop.app`，校验文件哈希和签名。
8. 启动安装版，通过应用快照核对运行提交和版本，并检查设置页在 1440px 与 390px 视口下的构建信息。
9. 关闭验收实例并正常重新打开安装版。任何安装或运行核验失败都会恢复旧包。

只生成安装包、不替换正式应用：

```sh
pnpm release:sync -- --no-install
```

重复构建且已单独完成检查时，可使用 `--skip-checks`。`--allow-dirty` 只用于开发验收，不作为正式发布依据。

## 独立核验

```sh
pnpm release:verify
```

该命令校验发布清单中的 DMG 和已安装应用。安装版运行核验的 JSON 与截图保存在 `release/verification/`。

标准 `pnpm dist` 也会在清理展开应用前生成发布清单。`scripts/cleanup-release.mjs` 保留 DMG、清单和验收证据，只删除展开应用目录。

## 发布检查清单

- `main` 工作区干净，发布提交就是准备交付的提交。
- 类型检查、全部测试和生产构建通过。
- DMG 的 SHA-256 与发布清单一致。
- 安装后的 `app.asar` 与打包产物一致。
- 应用快照中的 `build.appVersion` 和 `build.commit` 与清单一致。
- 设置 → 连接中直接显示“桌面版 版本号 · 提交”。
- 1440x900 和 390x844 设置页没有横向溢出。
- 安装失败时旧应用恢复且能够重新打开。
