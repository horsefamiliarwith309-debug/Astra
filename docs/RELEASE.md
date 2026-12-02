# Astra Desktop 预览包发布

预览版通过 DMG 手动安装。使用者退出应用后，从发布渠道下载新版 DMG，核对 SHA-256 后安装。正式发布须具备 Developer ID 签名。预览验证可显式允许临时签名。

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

在 Actions 中打开 **Package Astra Desktop**，点击 **Run workflow**。选 `preview` 生成临时签名的双架构 DMG，选 `signed` 生成已签名、公证的双架构 DMG 和更新 ZIP。构建完成后，可在运行记录的 Artifacts 下载文件。

`signed` 使用仓库变量 `ASTRA_DESKTOP_UPDATE_FEED_URL`。组织仓库使用 `https://github.com/matrixorigin/astra-desktop/releases/latest/download`。在仓库设置中配置以下 Secrets。

| Secret | 内容 |
| --- | --- |
| `DESKTOP_CSC_LINK` | Developer ID Application 证书及私钥的 Base64 P12 |
| `DESKTOP_CSC_KEY_PASSWORD` | P12 密码 |
| `DESKTOP_APPLE_NOTARY_KEY` | App Store Connect 公证密钥的 P8 文件内容 |
| `DESKTOP_APPLE_API_KEY_ID` | 公证密钥 ID |
| `DESKTOP_APPLE_API_ISSUER` | 公证密钥发行者 ID |

Action 只上传构建附件到该次运行。正式发版时，把 `signed` 产出的 `latest-mac.yml`、双架构 ZIP、DMG 和校验清单放到与构建版本一致的草稿 Release，核对后再公开为 Latest。清单里的 ZIP 链接固定到具体 tag。现有预览版用户需先通过正式 DMG 安装一次，后续版本才会自动提示。

正式安装版在启动时和每小时检查更新。点一次「更新并重启」即可下载、验证并安装。若有运行中的任务、未发送的草稿或附件，应用保留更新包并提示处理，之后可再次点击安装。
