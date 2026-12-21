# dsh-saturn-ctf

English | [简体中文](README.zh-CN.md)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) bundle that forwards CTF / pentest requests to the local [Saturn](https://github.com/Saturn-Universe/Saturn) runtime running its `ctf@1` mode in Docker sandboxes. When the optional visible sidebar terminal is available, you can watch progress live there; otherwise the run happens in the background and still reports back.

> Not affiliated with, sponsored by, or endorsed by the Saturn project or its author. This is an independent integration that only invokes the `saturn` CLI as an external program.

## Features

- **Auto dispatch** — an `agent/pre-step` listener inspects direct user messages. When a message matches a CTF / pentest keyword (`CTF`, `flag{`, 渗透, 靶场, 提权, 漏洞利用, 逆向, webshell, SQL 注入, ...) the plugin starts `saturn exec --mode ctf@1` in the session's working directory (in the optional sidebar terminal when available, otherwise in the background), and injects a notice so the DSH model waits instead of solving the task itself. When Saturn finishes, its final answer is delivered back into the same session with `agent.followup()`, and the DSH model reports it to the user.
- **Explicit tool** — `saturn_ctf(task, mode?, timeout_ms?)` runs the same pipeline and waits for the result.
- **Visible terminal (optional)** — when the Host exposes `terminalController`, progress is rendered live in a sidebar terminal tab named `Saturn CTF`; one Saturn run per session agent at a time, extra triggers queue up and reuse the same terminal. Without it, runs stay headless.
- **Fallback** — if the terminal service is unavailable, the terminal is closed, or the user takes over its input, the plugin falls back to an invisible background child process and still reports the result.

## Prerequisites

### Required

**DSH side**

- DSH `0.3.0-rc.2` or a compatible `0.3.x` release (declared as `engines.dsh: ^0.3.0-rc.2`).
- The shipped **Web app bundle** (`@deepseek-ai/dsh-web-app`), which provides the Host `terminalController` service and the sidebar terminal UI. Standard `web` profiles already include it; no extra plugin is needed for the visible terminal.
- For the settings panel: the client-module system and the sidebar/layout/locale bundles that the Web app already ships (`@deepseek-ai/dsh-client-ui-sidebar`, `@deepseek-ai/dsh-client-ui-layout`, `@deepseek-ai/dsh-client-locale`). They are listed under `dsh.client.inject` in `package.json`.

**Saturn side**

- [Saturn](https://github.com/Saturn-Universe/Saturn) CLI `0.1.5-dev.1` or newer on `PATH`, or at `~/.local/bin/saturn` (override with `saturnBin`). Install: `npm install -g @saturn-universe/cli@latest`.
- A Saturn model provider configured (`~/.saturn/config.toml`, default profile) — the Web UI panel or `saturn provider add` sets this up.
- Saturn's `ctf@1` mode installed:
  `saturn mode install https://github.com/Saturn-Universe/ctf-mode`
- A running Docker daemon and the sandbox image `ghcr.io/saturn-universe/saturn/saturn-sandbox:latest` (Saturn pulls it on first sandboxed run, or pull it manually: `docker pull ghcr.io/saturn-universe/saturn/saturn-sandbox:latest`).
- **Windows**: Node.js 18+ and Docker Desktop (WSL 2 backend recommended). Install the Saturn CLI with npm; the plugin finds the `saturn.cmd` shim automatically (`%APPDATA%\npm\saturn.cmd`, or override with `saturnBin`). Running the visible terminal through `cmd.exe`, PowerShell or pwsh is supported; the plugin detects the shell DSH opened and quotes the command accordingly. `cmd.exe` switches to UTF-8 (`chcp 65001`) first so Chinese progress lines render.

### Optional

- **Visible sidebar terminal** — enabled by default when `terminalController` is present (the Web app bundle supplies it). Set `visibleTerminal: false` in the bundle config to always run in the background. If the service is missing (for example in a headless profile), the plugin automatically falls back to a background child process; the run still works and the result is still reported.
- `@deepseek-ai/dsh-experimental-terminal-bundle` — only needed if you also want the agent's own `terminal_open` / `terminal_send` tools and the persistent terminal panel. This plugin does not depend on it.

## Installation

```bash
dsh plugin --profile web add dsh-saturn-ctf
```

Or install from source on GitHub: `dsh plugin --profile web add github:shizuki-mio/dsh-saturn-ctf`.

1. Clone this repository somewhere permanent (the bundle is installed as a link).
2. In DSH, open **Plugins** → **Add plugin** and pick the cloned directory, or use the `plugin_manager` tool with `action: "install_bundle"` and the absolute directory as `target`.
3. Send a message containing a CTF / pentest keyword, or call the `saturn_ctf` tool directly.

To verify the bundle is active, check that `saturn_ctf` appears in the tool list and that a sidebar terminal named `Saturn CTF` opens when a run starts.

### Configure from the Web UI

The bundle adds a **Saturn** entry to the sidebar panel list (under Plugins / Plugin marketplace / Automation, next to the other panel icons). Open it to fill in the Saturn model provider without using the command line:

- pick a preset (DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter) or type your own provider name, base URL, protocol and model IDs;
- paste the API key, optionally tick **Make it the default model**, and press **Save**;
- the current providers are listed with a ready / missing-key badge, plus **Test connection** and **Make default** buttons.

The panel calls Host routes under `/dsh-saturn-ctf/*` that shell out to the `saturn` CLI, so it needs the Saturn CLI installed. The key is passed to `saturn provider add --api-key-stdin` and ends up only in `~/.saturn/credentials.env`; it is never stored by this plugin or returned to the browser.

### Setting up your API key from the terminal

This plugin holds no API key of its own. Saturn does the model calls, so the key is configured once in Saturn's own config (`~/.saturn/`), and every DSH session reuses it.

Interactive way (recommended):

```bash
saturn provider add          # pick a provider, paste the key when asked
saturn provider test         # confirm the connection works
```

Non-interactive way, for example with DeepSeek:

```bash
saturn provider add deepseek \
  --name deepseek \
  --base-url https://api.deepseek.com/v1 \
  --protocol openai-chat \
  --models deepseek-chat,deepseek-reasoner \
  --default deepseek-chat \
  --api-key-stdin --no-probe --json
```

Pipe the key in via stdin (or use `--credential-ref env:MY_KEY` to reference an environment variable). `saturn provider add` stores the secret in `~/.saturn/credentials.env` and writes a `[providers.<name>]` block into `~/.saturn/config.toml` with `credential_ref = "env:SATURN_PROVIDER_<NAME>_API_KEY"`.

Manual way:

1. Put the key in `~/.saturn/credentials.env` (or export it in the environment Saturn runs in):

   ```
   SATURN_PROVIDER_DEEPSEEK_API_KEY=sk-...
   ```

2. Reference it from `~/.saturn/config.toml`:

   ```toml
   default_profile = "deepseek/deepseek-chat"

   [providers.deepseek]
   base_url = "https://api.deepseek.com/v1"
   protocol = "openai-chat"
   credential_ref = "env:SATURN_PROVIDER_DEEPSEEK_API_KEY"
   models = ["deepseek-chat", "deepseek-reasoner"]
   ```

3. Verify with `saturn provider test deepseek/deepseek-chat`.

Built-in presets and their default env keys: OpenAI (`OPENAI_API_KEY`), Anthropic (`ANTHROPIC_API_KEY`), Google Gemini (`GEMINI_API_KEY`), DeepSeek (`DEEPSEEK_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`). Custom OpenAI-compatible endpoints work too — pass your own `--base-url`, `--protocol` and `--models`.

Keep `~/.saturn/credentials.env` out of git (it is outside this repository).

## Configuration

Set in the bundle row's `config` (or override in `cordis.patch.yml`):

| Key | Default | Meaning |
| --- | --- | --- |
| `mode` | `ctf@1` | Saturn mode passed to `saturn exec --mode`. |
| `permissionMode` | `full` | Saturn permission mode (`strict` / `default` / `full`). |
| `timeoutMs` | `900000` | Per-run Saturn timeout in milliseconds. |
| `autoTrigger` | `true` | Enable keyword-based auto dispatch. |
| `includeSubagents` | `false` | Also trigger for subagent sessions. |
| `visibleTerminal` | `true` | Optional. Run inside the sidebar terminal when the Host provides `terminalController`; `false` always uses an invisible background process. |
| `saturnBin` | `''` | Explicit Saturn binary path. |
| `extraKeywords` | `[]` | Extra regular-expression sources added to the keyword list. |

## How it works

- `index.js` registers the `saturn_ctf` tool and the `agent/pre-step` listener.
- When `visibleTerminal` is enabled and the Host exposes `terminalController`, a run opens a visible agent terminal through `terminalController.openForAgent()` (the `ctx.terminals` registry lives inside an isolated Cordis group and is not reachable from this bundle). The terminal appears in the session sidebar as an `agent` tab named `Saturn CTF`. When the service is missing or `visibleTerminal: false`, the plugin spawns `saturn` directly in the background instead.
- `runner.mjs` runs `saturn exec ... --json`, appends raw frames to `run.jsonl`, converts them into readable progress lines on stdout (the terminal), and writes the final status to `status.json`. The plugin polls that file and reports the result into the conversation.

Example terminal output:

```
10:21:03 ▶ Saturn run submitted: <runId>
10:21:05 → tool ctf_scan_workspace {"root": "."}
10:21:07   ✔ ctf_scan_workspace done (success)
10:21:12 💬 ...
```

## Notes and limitations

- Auto-triggered runs use Saturn's `full` permission mode so headless tool approval never stalls the run. They execute inside the session's workspace, and the sidebar terminal is opened unconfined (Saturn needs Docker and network access).
- The terminal tab belongs to the session; closing it while a run is active makes the plugin report the run as failed. With `visibleTerminal: false` (or without the terminal service) runs are headless and the tab is never opened.
- If the user types into the terminal during a run, input control passes to the user and the next run falls back to the invisible background path.
- If Saturn blocks on a human question (`ask_operator`), the run ends at the configured timeout and the failure is reported back.
- Full run logs are written to `~/.dsh/saturn-ctf/runs/run-*/run.jsonl`.
- Keyword matching is intentionally broad (e.g. 逆向, 抓包 also match). Set `autoTrigger: false` to disable it, or adjust `extraKeywords`.
- Cross-platform: on Windows, Saturn is launched through `cmd.exe` when the resolved binary is a `.cmd`/`.bat` shim (npm's global install), stdin (the API key) is still piped, and a run is stopped with `taskkill /T /F` so the whole Saturn process tree ends. The visible terminal's command is quoted for the shell DSH actually opened (`cmd`, PowerShell, or POSIX shell).

## Files

- `index.js` — Host half: auto-dispatch, `saturn_ctf` tool, and the `/dsh-saturn-ctf/*` settings routes.
- `platform.mjs` — cross-platform Saturn launch helpers (Windows `.cmd` shim wrapping, shell-aware quoting, process-tree kill).
- `client.js` — browser half: sidebar **Saturn** entry and the provider setup panel.
- `runner.mjs` — runs `saturn exec --json` inside the sidebar terminal and renders progress lines.
- `cordis.patch.yml`, `locale/`, `icon.svg` — bundle patch, display metadata and icon.

## License and attribution

- This plugin is licensed under the **MIT License** — see [LICENSE](LICENSE).
- It does **not** include, copy, or link Saturn source code. It only invokes the installed `saturn` CLI as an external program and parses its JSON output, so Saturn's AGPL-3.0-only license does not extend to this plugin's code.
- Saturn itself is a separate project by mick0960, licensed under AGPL-3.0-only for its core runtime (its plugin SDK is Apache-2.0). See the [Saturn repository](https://github.com/Saturn-Universe/Saturn) for its license, `NOTICE`, and commercial licensing terms. "Saturn" is used here only to factually refer to that project.

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information on that site.
