# Changelog

## 0.3.4

- Update repository, homepage, bugs and LICENSE references after the GitHub
  account rename to `shizuki-mio`.

## 0.3.3

- Add a Simplified Chinese README (`README.zh-CN.md`); `README.md` stays English
  as the default and both files link to each other at the top.

## 0.3.2

- Windows support: find `saturn.cmd` in npm's global prefix; spawn `.cmd`/`.bat`
  shims through `cmd.exe /d /s /c` with proper quoting (stdin still piped for the
  API key); terminate the whole process tree with `taskkill /T /F`; quote the
  visible-terminal runner command for the shell DSH opened (`cmd`, PowerShell,
  pwsh, POSIX shell) and switch `cmd.exe` to UTF-8 first.
- New `platform.mjs` helper module shared by `index.js` and `runner.mjs`.

## 0.3.1

- Document the prerequisites explicitly: DSH Web app bundle + Saturn CLI, `ctf@1`
  mode, provider and Docker sandbox image are required; the visible sidebar
  terminal is optional (falls back to a background child process when
  `terminalController` is unavailable or `visibleTerminal: false`).
- Auto-dispatch notices and the `saturn_ctf` tool description now state whether
  the run is in the sidebar terminal or in the background.

## 0.3.0

- Add a **Saturn** entry to the sidebar panel list and a provider setup panel in the
  main column: fill in provider name, base URL, protocol, model IDs and API key
  (with presets for DeepSeek / OpenAI / Anthropic / Gemini / OpenRouter), save,
  test the connection and switch the default model from the Web UI.
- Host routes under `/dsh-saturn-ctf/*` (`state`, `provider`, `test`, `default`)
  shell out to the `saturn` CLI; the key is passed via stdin to
  `saturn provider add --api-key-stdin` and never stored by the plugin.
- Add `client.js` and the `dsh.client` manifest (`./client` export).

## 0.2.0

- Run Saturn inside a visible sidebar terminal (`terminalController.openForAgent`)
  so the user can watch progress live; `runner.mjs` renders the JSON event
  stream as readable lines.
- Fall back to an invisible background child process when the terminal service
  is unavailable, the terminal is closed, or the user takes over its input.
- Queue one Saturn run per session agent; reuse the same `Saturn CTF` terminal.
- Auto-dispatch CTF / pentest keywords from direct user messages and report
  Saturn's final answer back into the conversation with `agent.followup()`.
- Add the explicit `saturn_ctf(task, mode?, timeout_ms?)` tool.

## 0.1.0

- Initial version: auto-dispatch and `saturn_ctf` tool running Saturn in the
  background, reporting the result into the DSH session.
