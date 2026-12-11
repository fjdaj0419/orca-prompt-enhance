# 提示词增强（Orca 面板插件）

![提示词增强插件预览](assets/cover.png)

把粗糙想法或草稿一键重构为清晰、高执行力的 AI 提示词：金属灰工业科技风侧边栏，支持 5 栏风格、1–5 档优化强度调节、内置钥匙串加密密钥设置与一键稳定复制。

## 安装

### 方式 1：通过 Orca CLI 从 GitHub 安装

```bash
orca plugin install fjdaj0419/orca-prompt-enhance
```

首次安装会打印权限确认指纹，按提示加上 `--approve <fingerprint>` 再次执行即可启用。后续升级只需：

```bash
orca plugin update fjdaj0419.prompt-enhance
```

### 方式 2：在 Orca 社区插件市场安装

在 Orca 中打开 **Settings → Plugins**，搜索 **提示词增强**（`fjdaj0419.prompt-enhance`）即可安装。

## 快速上手

1. 点击 Orca 右侧栏闪电图标打开「提示词增强」。
2. 首次使用点击面板右上角 **⚙ 齿轮图标**，选择服务商预设（DeepSeek / OpenAI / OpenRouter / 硅基流动或任意 OpenAI 兼容接口），粘贴你的 API Key 保存即可。
   - 密钥通过 Orca 的 `secrets:own` 系统钥匙串加密保存在本地，不落明文。
3. 选择风格栏（**默认 / 结构化 / 编程 / 精炼 / 写作**）与 **1–5 档优化强度**，输入草稿后点「增强」（或按 `⌘↵` / `Ctrl+↵`）。
4. 结果可在 **预览 / 编辑 / 原文** 间切换，点击「复制结果」一键写入系统剪贴板。

## 5 栏风格说明

- **默认**：自然润色与梳理逻辑，不生硬套模板；如果在插件设置里填写了「自定义系统提示词」，优先作用于本栏。
- **结构化**：按角色、目标、任务步骤、输出格式、约束与验收标准分节组织。
- **编程**：面向编程 AI（Claude Code / Codex / Cursor）的工程交付指令。
- **精炼**：去除废话，压缩为高密度直出指令。
- **写作**：补全受众、语调、大纲与篇幅规范，适合文档与文案创作。

## 权限说明

- `settings:own`：读写本插件自身的模型、API 地址、温度与自定义系统提示词设置。
- `secrets:own`：将 API Key 加密存入 Orca 系统钥匙串。
- `trusted-worker`：用于在后台调用用户配置的 OpenAI 兼容接口，并调用系统原生剪贴板工具可靠写入 UTF-8 中文文本。

## 本地开发

```bash
orca plugin validate .
orca plugin test .
```

## License

MIT
