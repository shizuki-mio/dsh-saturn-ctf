# dsh-saturn-ctf

[English](README.md) | 简体中文

一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）插件包，把 CTF / 渗透测试请求转发给本机运行在 Docker 沙箱里的 [Saturn](https://github.com/Saturn-Universe/Saturn) 运行时（`ctf@1` 模式）。侧边栏可见终端，可以在里面实时看进度；如果没有侧边终端，任务在后台运行，结果照常回报。

> 与 Saturn 项目及其作者无关，也未获其赞助或背书。这是一个独立集成，只把 `saturn` CLI 当作外部程序调用。

## 功能

- **自动派发** — `agent/pre-step` 监听器检查用户直接消息。消息命中 CTF / 渗透测试关键词（`CTF`、`flag{`、渗透、靶场、提权、漏洞利用、逆向、webshell、SQL 注入……）时，插件会在会话工作目录里启动 `saturn exec --mode ctf@1`（终端可用时开在侧边栏终端，否则后台运行），并注入一条提示，让 DSH 模型等待而不是自己解题。Saturn 完成后，最终答案通过 `agent.followup()` 送回同一会话，由 DSH 模型向用户汇报。
- **显式工具** — `saturn_ctf(task, mode?, timeout_ms?)` 走同一条流水线并等待结果。
- **可见终端（可选）** — Host 提供 `terminalController` 时，进度实时渲染在名为 `Saturn CTF` 的侧边栏终端标签页里；每个会话 agent 同时只跑一个 Saturn 任务，额外的触发会排队并复用同一终端。没有终端服务时全程无界面运行。
- **回退** — 终端服务不可用、终端被关闭或用户接管输入时，插件自动回退到不可见的后台子进程，结果照样回报。

## 前置条件

### 必需

**DSH 侧**

- DSH `0.3.0-rc.2` 或兼容的 `0.3.x` 版本（`engines.dsh: ^0.3.0-rc.2`）。
- DSH 自带的 **Web app bundle**（`@deepseek-ai/dsh-web-app`），它提供 Host 的 `terminalController` 服务和侧边栏终端 UI。标准 `web` profile 已经包含，不需要额外装插件就能用可见终端。
- 配置面板需要：client-module 系统，以及 Web app 自带的 sidebar / layout / locale 客户端 bundle（`@deepseek-ai/dsh-client-ui-sidebar`、`@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-locale`）。它们写在 `package.json` 的 `dsh.client.inject` 里。

**Saturn 侧**

- [Saturn](https://github.com/Saturn-Universe/Saturn) CLI `0.1.5-dev.1` 或更新版本，在 `PATH` 上或位于 `~/.local/bin/saturn`（可用 `saturnBin` 覆盖）。安装：`npm install -g @saturn-universe/cli@latest`。
- 已配置的 Saturn 模型服务（`~/.saturn/config.toml` 里的默认 profile）——Web UI 面板或 `saturn provider add` 都能完成。
- 已安装 Saturn 的 `ctf@1` 模式：
  `saturn mode install https://github.com/Saturn-Universe/ctf-mode`
- 正在运行的 Docker 守护进程，以及沙箱镜像 `ghcr.io/saturn-universe/saturn/saturn-sandbox:latest`（Saturn 首次在沙箱里运行时会拉取，也可以手动 `docker pull ghcr.io/saturn-universe/saturn/saturn-sandbox:latest`）。
- **Windows**：Node.js 18+ 和 Docker Desktop（推荐 WSL 2 后端）。用 npm 安装 Saturn CLI；插件会自动找到 `saturn.cmd`（`%APPDATA%\npm\saturn.cmd`，也可以用 `saturnBin` 指定）。可见终端支持 `cmd.exe`、PowerShell 和 pwsh：插件会识别 DSH 实际打开的 shell 并相应地转义命令；`cmd.exe` 会先切到 UTF-8（`chcp 65001`），保证中文进度正常显示。

### 可选

- **侧边栏可见终端** — 有 `terminalController`（Web app bundle 提供）时默认启用。在 bundle 配置里设 `visibleTerminal: false` 可强制始终后台运行。服务缺失时（比如无界面的 profile）插件会自动回退到后台子进程，任务照常执行、结果照常回报。
- `@deepseek-ai/dsh-experimental-terminal-bundle` — 只有还想用 agent 自带的 `terminal_open` / `terminal_send` 工具和常驻终端面板时才需要。本插件不依赖它。

## 安装

```bash
dsh plugin --profile web add dsh-saturn-ctf
```

也可以从 GitHub 源码安装：`dsh plugin --profile web add github:shizuki-mio/dsh-saturn-ctf`。

1. 把仓库克隆到一个固定位置（bundle 以链接方式安装）。
2. 在 DSH 里打开 **插件** → **添加插件** 并选择克隆下来的目录，或者用 `plugin_manager` 工具，`action: "install_bundle"`，`target` 填该目录的绝对路径。
3. 发送一条含 CTF / 渗透测试关键词的消息，或直接调用 `saturn_ctf` 工具。

确认插件已生效：工具列表里出现 `saturn_ctf`，任务启动时会打开名为 `Saturn CTF` 的侧边栏终端。

### 在 Web 界面里配置

插件在侧边栏面板列表里新增一个 **Saturn** 入口（在插件 / 插件市场 / 自动化任务旁边，和其他面板图标排在一起）。点开就能填写 Saturn 模型服务，不用碰命令行：

- 选预设（DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter），或自己填服务名、Base URL、协议和模型 ID；
- 粘贴 API Key，需要的话勾上 **设为默认模型**，然后按 **保存**；
- 当前服务列表会显示「可用 / 缺少密钥」状态，还有 **测试连接** 和 **设为默认** 按钮。

面板调用 `/dsh-saturn-ctf/*` 下的 Host 路由，这些路由会去调用 `saturn` CLI，所以需要先装好 Saturn CLI。密钥通过 `saturn provider add --api-key-stdin` 传入，最终只保存在 `~/.saturn/credentials.env`；本插件不保存密钥，也不会把密钥回传给浏览器。

### 在终端里配置 API Key

本插件自己不带 API Key。模型调用由 Saturn 完成，所以密钥只需在 Saturn 自己的配置（`~/.saturn/`）里配一次，所有 DSH 会话共用。

交互方式（推荐）：

```bash
saturn provider add          # 选服务，按提示粘贴密钥
saturn provider test         # 确认连接可用
```

非交互方式，以 DeepSeek 为例：

```bash
saturn provider add deepseek \
  --name deepseek \
  --base-url https://api.deepseek.com/v1 \
  --protocol openai-chat \
  --models deepseek-chat,deepseek-reasoner \
  --default deepseek-chat \
  --api-key-stdin --no-probe --json
```

密钥通过 stdin 传入（也可以用 `--credential-ref env:MY_KEY` 引用环境变量）。`saturn provider add` 会把密钥写进 `~/.saturn/credentials.env`，并在 `~/.saturn/config.toml` 里写一个 `[providers.<name>]` 块，其中 `credential_ref = "env:SATURN_PROVIDER_<NAME>_API_KEY"`。

手动方式：

1. 把密钥放进 `~/.saturn/credentials.env`（或在 Saturn 运行的环境里导出）：

   ```
   SATURN_PROVIDER_DEEPSEEK_API_KEY=sk-...
   ```

2. 在 `~/.saturn/config.toml` 里引用它：

   ```toml
   default_profile = "deepseek/deepseek-chat"

   [providers.deepseek]
   base_url = "https://api.deepseek.com/v1"
   protocol = "openai-chat"
   credential_ref = "env:SATURN_PROVIDER_DEEPSEEK_API_KEY"
   models = ["deepseek-chat", "deepseek-reasoner"]
   ```

3. 用 `saturn provider test deepseek/deepseek-chat` 验证。

内置预设及其默认环境变量名：OpenAI（`OPENAI_API_KEY`）、Anthropic（`ANTHROPIC_API_KEY`）、Google Gemini（`GEMINI_API_KEY`）、DeepSeek（`DEEPSEEK_API_KEY`）、OpenRouter（`OPENROUTER_API_KEY`）。自定义的 OpenAI 兼容端点也可以，自己传 `--base-url`、`--protocol` 和 `--models` 就行。

别把 `~/.saturn/credentials.env` 提交进 git（它在仓库外面）。

## 配置

在 bundle 那一行的 `config` 里设置（或在 `cordis.patch.yml` 里覆盖）：

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `mode` | `ctf@1` | 传给 `saturn exec --mode` 的 Saturn 模式。 |
| `permissionMode` | `full` | Saturn 权限模式（`strict` / `default` / `full`）。 |
| `timeoutMs` | `900000` | 单次 Saturn 运行超时（毫秒）。 |
| `autoTrigger` | `true` | 是否启用关键词自动派发。 |
| `includeSubagents` | `false` | 是否对子 agent 会话也触发。 |
| `visibleTerminal` | `true` | 可选。Host 提供 `terminalController` 时在侧边栏终端里运行；`false` 则始终使用不可见的后台进程。 |
| `saturnBin` | `''` | 显式指定 Saturn 可执行文件路径。 |
| `extraKeywords` | `[]` | 追加到关键词列表的正则表达式源码。 |

## 工作原理

- `index.js` 注册 `saturn_ctf` 工具和 `agent/pre-step` 监听器。
- `visibleTerminal` 启用且 Host 暴露 `terminalController` 时，一次运行会通过 `terminalController.openForAgent()` 打开可见的 agent 终端（`ctx.terminals` 注册表在隔离的 Cordis 分组里，本 bundle 拿不到）。终端以名为 `Saturn CTF` 的 `agent` 标签页出现在会话侧边栏。服务缺失或 `visibleTerminal: false` 时，插件直接在后台启动 `saturn`。
- `runner.mjs` 执行 `saturn exec ... --json`，把原始帧追加到 `run.jsonl`，转成可读的进度行输出到 stdout（终端），进程结束时把最终状态写入 `status.json`。插件轮询这个文件，把结果回报到对话里。

终端输出示例：

```
10:21:03 ▶ Saturn run submitted: <runId>
10:21:05 → tool ctf_scan_workspace {"root": "."}
10:21:07   ✔ ctf_scan_workspace done (success)
10:21:12 💬 ...
```

## 说明与限制

- 自动触发的运行使用 Saturn 的 `full` 权限模式，避免无人值守时卡在工具审批上。它们在会话工作区里执行，侧边栏终端以不受限模式打开（Saturn 需要 Docker 和网络访问）。
- 终端标签页属于会话；运行期间关掉它会让插件把这次运行报为失败。`visibleTerminal: false`（或没有终端服务）时全程无界面，不会开标签页。
- 如果用户在运行期间往终端里打字，输入控制权就交给用户，下一次运行会回退到不可见的后台路径。
- 如果 Saturn 卡在需要人回答的问题（`ask_operator`），运行会在配置的超时时间结束，并把失败回报回来。
- 完整运行日志写到 `~/.dsh/saturn-ctf/runs/run-*/run.jsonl`。
- 关键词匹配刻意写得比较宽（比如「逆向」「抓包」也会命中）。设 `autoTrigger: false` 可关闭，或用 `extraKeywords` 调整。
- 跨平台：Windows 上如果解析出来的可执行文件是 `.cmd`/`.bat` 包装脚本（npm 全局安装），会通过 `cmd.exe` 启动，stdin（API Key）照样走管道；终止运行时用 `taskkill /T /F` 结束整棵 Saturn 进程树。可见终端里的命令会按 DSH 实际打开的 shell（`cmd`、PowerShell 或 POSIX shell）转义。

## 文件

- `index.js` — Host 侧：自动派发、`saturn_ctf` 工具、`/dsh-saturn-ctf/*` 配置路由。
- `platform.mjs` — 跨平台的 Saturn 启动辅助（Windows `.cmd` 包装、按 shell 转义、结束进程树）。
- `client.js` — 浏览器侧：侧边栏 **Saturn** 入口和模型服务配置面板。
- `runner.mjs` — 在侧边栏终端里执行 `saturn exec --json` 并渲染进度行。
- `cordis.patch.yml`、`locale/`、`icon.svg` — bundle patch、显示元数据和图标。

## 许可与署名

- 本插件采用 **MIT 许可证** —— 见 [LICENSE](LICENSE)。
- 本插件**不包含、不复制、也不链接** Saturn 的源代码。它只把已安装的 `saturn` CLI 当作外部程序调用并解析其 JSON 输出，因此 Saturn 的 AGPL-3.0-only 许可证不延伸到本插件代码。
- Saturn 本身是 mick0960 的独立项目，其核心运行时采用 AGPL-3.0-only（插件 SDK 为 Apache-2.0）。许可证、`NOTICE` 和商业授权条款见 [Saturn 仓库](https://github.com/Saturn-Universe/Saturn)。这里提到「Saturn」只是对该项目的事实性指称。

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。
