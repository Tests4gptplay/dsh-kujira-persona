## 原始模型名称、Antigravity 与 Google Gemini 官方计费 / Original model names, Antigravity & Google Gemini billing

- **恢复原始模型名称：** 中文界面下 Gemini 在设置页与桌宠中统一显示为 `Gemini`，不再使用自定义中文别名“星猫”；官方自带中文名的模型（豆包 / Seed、混元）及原创角色星璃保持不变。
- **移除一次性基础设定覆盖／迁移脚本：** 首次安装直接初始化默认档案，已有档案升级时原样保留，不再触发后台迁移任务或生成更新包通知；旧版残留的迁移通知不再注入提示词。
- **Antigravity CLI / ACP 额度联动：** 自动对接 `antigravity-acp` 官方 `agy usage` 接口，按当前前台模型区分官方额度分组（如 `Gemini Models`、`Claude and GPT models`），在桌宠气泡与设置页展示 5 小时与每周剩余比例及重置时间，并支持手动强制刷新与停用组提示。
- **Google Gemini API 官方只读查询：** 在设置页「公司与接入方式」新增 Google Gemini 配置，支持通过 Google Cloud Monitoring 查询本月输出 Token 与请求数，并可选配 BigQuery 账单导出表查询本月 Gemini API 实际支出。

- **Original model names:** Gemini displays as `Gemini` instead of a custom Chinese alias; models with official Chinese names and original character Stella remain unchanged.
- **Removed one-time default migration agent:** First install seeds defaults directly and upgrades keep existing profiles untouched without staging update packages or running background migration tasks; legacy notice files left on disk are excluded from prompts.
- **Antigravity CLI / ACP quota integration:** Automatically reads official `agy usage` quotas via `antigravity-acp`, separating official model groups (`Gemini Models` vs `Claude and GPT models`) and showing 5-hour / weekly remaining allowance and reset times in the pet bubble.
- **Google Gemini API official read-only billing & usage:** Added Google Gemini to Settings → Company and connection method using Google Cloud Monitoring (monthly output tokens and requests) and optional BigQuery Billing Export (exact monthly Gemini API spend).

## 安装与升级 / Install & upgrade

DSH Desktop：打开 **插件 → 添加插件**，在 **包名或地址** 填入：

```text
github:Tests4gptplay/dsh-kujira-persona#v2.4.5
```

安装或升级前，先关闭已显示的桌宠和提示气泡。也可以把下方的 [安装包下载地址](https://github.com/Tests4gptplay/dsh-kujira-persona/releases/download/v2.4.5/dsh-kujira-persona-2.4.5.tgz) 填到同一入口。npm 安装沿用现有包名：`dsh-kujira-persona@2.4.5` 或 `@tests4gptplay/dsh-kujira-persona@2.4.5`。

In DSH Desktop, close visible pets and bubbles before installing or updating, then enter the GitHub source above in **Plugins → Add Plugin**. For npm upgrades, keep the package name you already use.

Web：

```sh
dsh plugin --profile web add 'github:Tests4gptplay/dsh-kujira-persona#v2.4.5'
```
