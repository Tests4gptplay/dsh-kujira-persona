# 来源、署名与角色资料

Kujira 是基于 AI 娘化社区设定制作的同人项目。角色预设、对话扩充和桌宠动画由本项目整理与实现。

## 角色与文字资料

DeepSeek 鲸鱼娘保留原有署名链：上善无形的鲸鱼娘原型「溟月」→ ZipZipPipe 的 DeepSeek 女仆二创 → 本插件文字整理与自定义设定。原有角色条件及 CC BY-NC-SA 4.0 保留。

GPT、Gemini、Claude、Grok、GLM、Kimi、Qwen、MiniMax、Llama、豆包／Seed 的视觉母题来自 ZipZipPipe [《AI娘化》](https://www.pixiv.net/artworks/148186519)。相关角色图号分别为 p03、p04、p02、p07、p06、p05、p12、p15、p13、p10。

文字资料依据 `Tests4gptplay/ai-gijinka-art-world` 的 `CHARACTER_ATLAS.md`、`WORLDVIEW_AND_FANON.md` 和 `RIGHTS.md`，固定于[资料快照 `9ca080d`](https://github.com/Tests4gptplay/ai-gijinka-art-world/tree/9ca080de39b79e94e940880b48e2eb057706d501)。角色文字、默认表达和称呼依据这些资料重新整理撰写，并可继续按用户设定调整。

用户创建的角色、故事、个人记忆和模型绑定作为用户自定义档案保存在本机，通过 DSH 对话编辑。

### 1.6.1 补充的外形资料

| 角色 | 外形来源 |
| --- | --- |
| Mistral | ZipZipPipe《AI娘化》，Pixiv 148186519 p09 |
| 混元 | ZipZipPipe《一些更新》，Pixiv 150718881 p03 |
| MiMo | 甶丶《娘化mimo》，2026-08-30 |

完整出处见 [资料来源](world/_资料来源.md)。

## 2.0.0 动画图集

角色图集依据角色参考图及 `ai-gijinka-art-world` [固定快照 `d858777`](https://github.com/Tests4gptplay/ai-gijinka-art-world/tree/d8587770c24ce684427f5b5f9ad4ca09289aba8e) 的角色资料，通过 AI 生成与整理。GPT 主要参照三张 Q 版角色图；其他角色分别沿用自己的发型、服饰、配件和外形母题。

多帧图集经过选帧、裁切和时间线编排，用于桌宠的待机、工作、等待、结果及交互动作。部分功能阶段共用中性动作。动画素材与播放方式见 [桌宠说明](pet/NOTICE.md)。

本项目内容按根目录 [LICENSE](LICENSE) 的范围使用；第三方角色设计和参考作品分别适用各原作者的使用条件与署名要求。

## 第三方软件参考

桌宠的活动分类和问题工具识别含对 [QCYTSN/dsh-dafeiyu](https://github.com/QCYTSN/dsh-dafeiyu) 代码的适配，原项目署名为 2026 QCYTSN，采用 MIT 许可。动作优先级和时间线行为亦参考其文档与动画模型。

相关适配代码保留原 MIT 许可，全文见 [pet/dsh-dafeiyu-LICENSE.txt](pet/dsh-dafeiyu-LICENSE.txt)。

Antigravity (ACP) 额度联动与独立兜底方案参考了 [AlaIchhe/dsh-antigravity-acp](https://github.com/AlaIchhe/dsh-antigravity-acp)（包名 `dsh-bundle-antigravity-acp`，署名为 `Copyright (c) 2026 dsh-bundle-antigravity-acp contributors`，采用 MIT 许可）的设计思路与接口约定：包括兼容其宿主侧 Cordis 服务 `antigravity.readQuota`、通过官方 `agy` CLI 的只读命令 `agy usage --json` 读取套餐额度，以及使用 `ANTIGRAVITY_GEMINI_DIR`、`ANTIGRAVITY_APP_DATA_DIR`、`AGY_CLI_FORCE_FILE_TOKEN_STORAGE` 环境变量实现隔离账号目录。Kujira 中的独立兜底模块（`pet/usage-antigravity.js`）与设置界面为独立重写实现，未复制原项目源码。
