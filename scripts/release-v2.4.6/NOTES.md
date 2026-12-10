## Antigravity 独立 CLI 兜底与账户下拉状态持久化 / Antigravity standalone CLI fallback & dropdown persistence

- **Antigravity (ACP) 独立 CLI 兜底（Windows / macOS / Linux）：** 优先复用宿主 Antigravity 插件服务（`antigravity.readQuota`）；当未安装宿主查询插件或使用其他第三方 ACP 插件时，自动回退调用本机官方 `agy usage --json` 读取套餐额度，支持自动／独立／仅宿主三档模式，以及系统默认／Kujira 独立隔离／自定义账号目录。
- **统一账户接入入口与下拉即时保存：** 在设置页「公司与接入方式」下拉菜单新增 `Gemini · Antigravity · ACP / CLI 兜底`，选定后在下方「账户查询」卡片直接展示状态、登录与测试操作；下拉选项变更后即刻保存当前显示状态，重启或重新打开设置页后保持不变。
- **精简 Gemini 账户查询：** 移除依赖 GCP 结算账号的 Google Gemini API（Cloud Monitoring / BigQuery）接入；普通 Gemini API 接入静默跳过查询，聚焦 Antigravity ACP 与独立 CLI 兜底。
- **宿主凭据注入修复：** 客户端补齐 `@deepseek-ai/dsh-api-remotes` 依赖声明，修复部分界面下宿主凭据写入服务未就绪的问题。

- **Antigravity standalone CLI fallback (Windows / macOS / Linux):** Reuses the Host Antigravity plugin (`antigravity.readQuota`) when available, and falls back to the local official `agy usage --json` CLI when using another ACP plugin without quota support, with `auto` / `standalone` / `host-only` modes and system / Kujira-isolated / custom account directories.
- **Unified account dropdown & immediate state persistence:** Added `Gemini · Antigravity · ACP / CLI fallback` inside Settings → Company and connection method with inline controls under Account lookup; dropdown selections save immediately and persist across reloads and restarts.
- **Streamlined Gemini lookup:** Removed the GCP billing-gated Google Gemini API (Cloud Monitoring / BigQuery) adapter; plain Gemini API endpoints stay silently unsupported while Antigravity ACP + CLI fallback handles quota display.
- **Host credential injection fix:** Declared `@deepseek-ai/dsh-api-remotes` in client plugin metadata so Host credential storage stays reliably available.

## 开源参考与鸣谢 / Third-Party Reference

- Antigravity (ACP) 额度联动与独立兜底方案参考了 [AlaIchhe/dsh-antigravity-acp](https://github.com/AlaIchhe/dsh-antigravity-acp)（`dsh-bundle-antigravity-acp`，`Copyright (c) 2026 dsh-bundle-antigravity-acp contributors`，MIT License）的接口约定与设计思路（宿主 `antigravity.readQuota` 服务、`agy usage --json` 只读额度查询，以及 `ANTIGRAVITY_GEMINI_DIR` / `ANTIGRAVITY_APP_DATA_DIR` / `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` 账号隔离机制）。Kujira 中的 `pet/usage-antigravity.js` 与设置界面为独立重写实现，详见 [NOTICE.md](https://github.com/Tests4gptplay/dsh-kujira-persona/blob/v2.4.6/NOTICE.md)。

## 安装与升级 / Install & upgrade

DSH Desktop：打开 **插件 → 添加插件**，在 **包名或地址** 填入：

```text
github:Tests4gptplay/dsh-kujira-persona#v2.4.6
```

安装或升级前，先关闭已显示的桌宠和提示气泡。也可以把下方的 [安装包下载地址](https://github.com/Tests4gptplay/dsh-kujira-persona/releases/download/v2.4.6/dsh-kujira-persona-2.4.6.tgz) 填到同一入口。npm 安装沿用现有包名：`dsh-kujira-persona@2.4.6` 或 `@tests4gptplay/dsh-kujira-persona@2.4.6`。

In DSH Desktop, close visible pets and bubbles before installing or updating, then enter the GitHub source above in **Plugins → Add Plugin**. For npm upgrades, keep the package name you already use.

Web：

```sh
dsh plugin --profile web add 'github:Tests4gptplay/dsh-kujira-persona#v2.4.6'
```
