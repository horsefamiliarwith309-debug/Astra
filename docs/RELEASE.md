# Astra Desktop 预览包发布

首次通过 DMG 安装时，请从发布页下载适合本机架构的文件并核对 SHA-256。预览版使用 macOS 临时签名，正式版使用 Developer ID 签名和 Apple 公证。

## 构建与核验

```sh
ASTRA_DESKTOP_PREVIEW_SIGNING=1 pnpm release:sync -- --no-install
```

本命令运行类型检查和测试，构建当前架构的 DMG，并输出 `release/release-manifest.json`。清单包含构建提交、DMG 的 SHA-256 和应用 `app.asar` 的 SHA-256。

使用 `--all-archs --no-install` 同时构建 Intel 和 Apple Silicon 的 DMG。双架构构建会分别使用对应架构的 Electron，并在生成清单前校验实际可执行文件架构。使用 `pnpm release:verify` 核对发布清单。标准 `pnpm dist` 在清理展开应用前生成清单。清理只移除展开的应用，保留 DMG 和验证记录。

## 发布前检查

- 类型检查、测试和生产构建通过。
- 确认发布清单与交付的提交、DMG 和应用内容一致。
- 在隔离的桌面和 CLI 数据目录中启动安装包，检查版本、工作区、首轮对话和审批。
- 在两种架构的实机上验证对应的 DMG，正式分发前完成签名与公证验收。

## GitHub 手动打包

在 Actions 中打开 **Package Astra Desktop**，点击 **Run workflow**。两种模式都会生成双架构 DMG、更新 ZIP 和更新清单。选 `preview` 使用临时签名，更新源固定为运行 Action 的 GitHub 仓库，无需 Apple Secrets。选 `signed` 使用 Developer ID 签名和 Apple 公证。构建完成后，可在运行记录的 Artifacts 下载文件。

`signed` 使用仓库变量 `ASTRA_DESKTOP_UPDATE_FEED_URL`。组织仓库使用 `https://github.com/matrixorigin/astra-desktop/releases/latest/download`。在仓库设置中配置以下 Secrets。

| Secret | 内容 |
| --- | --- |
| `DESKTOP_CSC_LINK` | Developer ID Application 证书及私钥的 Base64 P12 |
| `DESKTOP_CSC_KEY_PASSWORD` | P12 密码 |
| `DESKTOP_APPLE_NOTARY_KEY` | App Store Connect 公证密钥的 P8 文件内容 |
| `DESKTOP_APPLE_API_KEY_ID` | 公证密钥 ID |
| `DESKTOP_APPLE_API_ISSUER` | 公证密钥发行者 ID |

Action 只上传构建附件到该次运行。需要开放更新时，把该次构建产出的 `latest-mac.yml`、双架构 ZIP、DMG 和校验清单放到更新源仓库里与构建版本一致的 `v<版本>` 草稿 Release，核对后公开为 Latest。清单里的 ZIP 链接固定到具体 tag。首次从没有更新功能的旧版切换时，需要手动安装一次新 DMG。

启用了更新的安装版在启动时和每小时检查更新。点一次「更新并重启」即可下载、验证并安装。预览版信任打包时指定仓库的发布附件，并检查 ZIP 校验值、应用标识、版本、架构和临时签名。正式版仍要求匹配的 Developer ID 签名。每个更新源的 Latest Release 只交付一种签名模式，切换签名模式时通过对应的 DMG 安装。

若有运行中的任务、未发送的草稿或附件，应用保留更新包并提示处理，之后可再次点击安装。
