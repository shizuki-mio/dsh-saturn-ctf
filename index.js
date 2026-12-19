/**
 * dsh-saturn-ctf — dispatch CTF / pentest requests to the local Saturn runtime.
 *
 * Runs `saturn exec --mode ctf@1` inside a visible DSH sidebar terminal so the
 * user can watch progress live. A small runner script (runner.mjs) turns the
 * raw JSON frames into readable progress lines and writes the final status to
 * disk; this plugin polls that status file and reports the result back into
 * the conversation.
 *
 * Two ways in:
 *   1. Automatic: an `agent/pre-step` listener watches direct user messages
 *      for CTF / pentest keywords. On a hit it starts Saturn in the visible
 *      terminal, injects a notice telling the DSH model not to solve the task
 *      itself, and later wakes the agent with `agent.followup()` carrying
 *      Saturn's final answer.
 *   2. Explicit: the `saturn_ctf` tool runs the same pipeline and waits for
 *      the result synchronously.
 *
 * If the visible terminal service is unavailable, it falls back to a plain
 * background child process (invisible).
 */
import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWindows, prependPath, quoteCmdArg, spawnSaturn, terminateChild } from './platform.mjs'

export const name = 'saturn-ctf'
export const inject = ['tools']

const RUNNER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runner.mjs')
const TERMINAL_NAME = 'Saturn CTF'

const DEFAULTS = {
  mode: 'ctf@1',
  permissionMode: 'full',
  timeoutMs: 900000,
  autoTrigger: true,
  includeSubagents: false,
  saturnBin: '',
  extraKeywords: [],
  visibleTerminal: true,
}

const DEFAULT_PATTERNS = [
  /\bctf\b/i,
  /\bflag\s*\{/i,
  /\bpwn(?:able)?\b/i,
  /\bexploit\b/i,
  /\bgetshell\b/i,
  /\bwebshell\b/i,
  /\bsqlmap\b/i,
  /\bsql\s*injection\b/i,
  /\bxss\b/i,
  /\bssrf\b/i,
  /\brce\b/i,
  /\blfi\b/i,
  /\bcve-\d{4}-\d+/i,
  /\b0day\b/i,
  /\bawd\b/i,
  /渗透/,
  /靶场/,
  /提权/,
  /漏洞利用/,
  /漏洞挖掘/,
  /挖洞/,
  /打点/,
  /横向移动/,
  /内网渗透/,
  /内网横向/,
  /反弹\s*shell/i,
  /命令注入/,
  /文件上传漏洞/,
  /越权/,
  /未授权访问/,
  /逻辑漏洞/,
  /逆向/,
  /脱壳/,
  /免杀/,
  /抓包/,
  /红队/,
  /代码审计/,
  /固件分析/,
  /栈溢出/,
  /堆溢出/,
  /格式化字符串/,
  /沙箱逃逸/,
]

function resolveConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  const merged = { ...DEFAULTS, ...c }
  if (typeof merged.mode !== 'string' || merged.mode.trim() === '') merged.mode = DEFAULTS.mode
  if (!['strict', 'default', 'full'].includes(merged.permissionMode)) merged.permissionMode = DEFAULTS.permissionMode
  if (!Number.isFinite(merged.timeoutMs) || merged.timeoutMs <= 0) merged.timeoutMs = DEFAULTS.timeoutMs
  merged.autoTrigger = merged.autoTrigger !== false
  merged.includeSubagents = merged.includeSubagents === true
  merged.visibleTerminal = merged.visibleTerminal !== false
  if (typeof merged.saturnBin !== 'string') merged.saturnBin = ''
  if (!Array.isArray(merged.extraKeywords)) merged.extraKeywords = []
  return merged
}

function resolveSaturnBin(configured) {
  if (configured && configured.trim() !== '') return configured
  const exe = isWindows ? '.cmd' : ''
  const candidates = isWindows
    ? [
      path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'npm', `saturn${exe}`),
      path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'Programs', 'saturn', `saturn${exe}`),
      path.join(homedir(), '.local', 'bin', `saturn${exe}`),
      path.join(homedir(), '.local', 'bin', 'saturn'),
    ]
    : [
      path.join(homedir(), '.local', 'bin', 'saturn'),
      '/usr/local/bin/saturn',
      '/usr/bin/saturn',
    ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return 'saturn'
}

function messageText(msg) {
  if (!msg || !Array.isArray(msg.content)) return ''
  return msg.content
    .map(block => (block && block.type === 'text' && typeof block.text === 'string') ? block.text : '')
    .filter(Boolean)
    .join('\n')
}

function matchText(text, patterns) {
  for (const pattern of patterns) {
    const m = text.match(pattern)
    if (m) return m[0].slice(0, 40)
  }
  return null
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

export function shellKindOf(shell) {
  const raw = String(shell?.path || shell?.name || '').toLowerCase()
  const name = raw.split(/[\\/]/).pop().replace(/\.exe$/, '')
  return name
}

/** Quote one argument for the interactive shell that receives the command. */
export function quoteForShell(shell, value) {
  const kind = shellKindOf(shell) || (isWindows ? 'cmd' : 'sh')
  if (kind === 'cmd') return quoteCmdArg(value)
  if (kind === 'powershell' || kind === 'pwsh') return `'${String(value).replace(/'/g, "''")}'`
  return shellQuote(value)
}

/** Build the command line that launches runner.mjs inside the terminal's shell. */
export function runnerCommand(shell, files) {
  const kind = shellKindOf(shell) || (isWindows ? 'cmd' : 'sh')
  const parts = [process.execPath, RUNNER_PATH, files.configPath].map(v => quoteForShell(shell, v))
  // cmd's console defaults to the OEM code page; switch to UTF-8 so the
  // runner's Chinese progress lines and non-ASCII paths render correctly.
  if (kind === 'cmd') return `chcp 65001>nul & ${parts.join(' ')}`
  if (kind === 'powershell' || kind === 'pwsh') return `& ${parts.join(' ')}`
  return parts.join(' ')
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    // Keep this timer ref'd: the poll loop is what keeps the explicit tool call alive.
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

function formatReport(job, res) {
  const lines = []
  lines.push('[Saturn ctf@1 回报]')
  const oneLine = String(job.prompt ?? '').replace(/\s+/g, ' ').trim()
  lines.push(`任务：${oneLine.slice(0, 200)}${oneLine.length > 200 ? '…' : ''}`)
  const status = res.ok ? 'completed' : res.status
  lines.push(`状态：${status}${res.ok ? '' : '（未成功完成）'}${res.runId ? ` · runId: ${res.runId}` : ''} · 耗时 ${(res.elapsedMs / 1000).toFixed(1)}s`)
  if (res.terminalName) lines.push(`终端：${res.terminalName}${res.terminalId ? ` · ${res.terminalId}` : ''}（侧边栏标签页，可回看进度）`)
  if (res.error) lines.push(`错误：${res.error}`)
  lines.push('')
  lines.push('Saturn 最终结论：')
  const text = (res.finalText || '').trim()
  if (text) {
    const max = 20000
    lines.push(text.length > max ? `${text.slice(0, max)}\n…（已截断，完整内容见日志：${res.logPath}）` : text)
  } else {
    lines.push('（Saturn 没有返回最终文本，请查看日志）')
  }
  lines.push('')
  lines.push(`完整日志：${res.logPath}`)
  return lines.join('\n')
}

function buildSaturnArgs({ promptPath, mode, permissionMode, timeoutMs }) {
  return [
    'exec',
    '--mode', mode,
    '--permission-mode', permissionMode,
    '--text-file', promptPath,
    '--timeout-ms', String(Math.max(1, Math.floor(timeoutMs))),
    '--json',
  ]
}

function prepareRunFiles({ logDir, cwd, prompt, saturnBin, mode, permissionMode, timeoutMs }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const runDir = path.join(logDir, `run-${stamp}-${randomUUID().slice(0, 8)}`)
  mkdirSync(runDir, { recursive: true })
  const promptPath = path.join(runDir, 'prompt.txt')
  writeFileSync(promptPath, prompt, 'utf8')
  const logPath = path.join(runDir, 'run.jsonl')
  const statusPath = path.join(runDir, 'status.json')
  const configPath = path.join(runDir, 'config.json')
  writeFileSync(configPath, JSON.stringify({
    saturnBin,
    cwd,
    args: buildSaturnArgs({ promptPath, mode, permissionMode, timeoutMs }),
    logPath,
    statusPath,
  }), 'utf8')
  return { runDir, promptPath, logPath, statusPath, configPath }
}

/* ------------------------------------------------------------------ */
/* Visible terminal path                                              */
/* ------------------------------------------------------------------ */

/*
 * The terminal registry (`ctx.terminals`) lives inside an isolated Cordis
 * group in the shipped terminal bundle, so this plugin cannot reach it. The
 * root `terminalController` service is reachable and opens the same kind of
 * sidebar terminal via `openForAgent`; its handle writes input and reads state.
 */

const TERMINAL_COLS = 160
const TERMINAL_ROWS = 40

function terminalRunning(handle) {
  try {
    return Boolean(handle) && handle.info?.state === 'running'
  } catch {
    return false
  }
}

function terminalUsable(handle) {
  try {
    return terminalRunning(handle) && handle.info?.control === 'agent'
  } catch {
    return false
  }
}

function hasVisibleTerminal(ctx) {
  try {
    const controller = ctx.get('terminalController')
    return Boolean(controller && typeof controller.openForAgent === 'function')
  } catch {
    return false
  }
}

async function openVisibleTerminal(ctx, agent, state) {
  const controller = ctx.get('terminalController')
  if (!controller || typeof controller.openForAgent !== 'function') return null
  if (terminalUsable(state.terminal)) return state.terminal

  const cwd = state.cwd || process.cwd()
  let policy
  try {
    const sandboxPolicy = ctx.get('sandboxPolicy')
    policy = sandboxPolicy?.resolve
      ? sandboxPolicy.resolve({ session: agent.session })
      : undefined
  } catch { /* fall through to the permissive policy */ }
  if (!policy) policy = { mode: 'danger-full-access', workspaceRoot: cwd, sessionId: agent.session?.id }
  // Saturn needs Docker and network access; run the terminal unconfined like the
  // background path did, regardless of the session's sandbox mode.
  if (policy.mode !== 'danger-full-access') policy = { ...policy, mode: 'danger-full-access' }

  const signal = new AbortController().signal
  const handle = await controller.openForAgent(agent, {
    title: TERMINAL_NAME,
    cwd,
    cols: TERMINAL_COLS,
    rows: TERMINAL_ROWS,
    policy,
    preferredShells: [],
  }, signal)
  state.terminal = handle
  state.terminalId = handle.id
  return handle
}

async function runInVisibleTerminal(ctx, agent, job, cfg, binPath, logDir) {
  const state = getState(agent.id)
  let handle
  try {
    handle = await openVisibleTerminal(ctx, agent, state)
  } catch (error) {
    ctx.logger?.warn?.(`saturn-ctf: cannot open visible terminal: ${error?.message}`)
    state.terminal = undefined
    state.terminalId = undefined
    return null
  }
  if (!handle) return null

  const files = prepareRunFiles({
    logDir,
    cwd: state.cwd,
    prompt: job.prompt,
    saturnBin: binPath,
    mode: cfg.mode,
    permissionMode: cfg.permissionMode,
    timeoutMs: cfg.timeoutMs,
  })
  const shell = handle?.info?.shell
  const command = runnerCommand(shell, files)
  try {
    // Give a freshly opened interactive shell a moment to reach its prompt.
    await sleep(300, job.abort?.signal)
    await handle.write(`${command}\r`)
  } catch (error) {
    ctx.logger?.warn?.(`saturn-ctf: visible terminal write failed: ${error?.message}`)
    state.terminal = undefined
    state.terminalId = undefined
    return null
  }

  const terminalId = handle.id
  const startedAt = Date.now()
  const deadline = startedAt + cfg.timeoutMs + 30000
  const pollMs = 1000
  while (Date.now() < deadline) {
    if (job.abort?.signal?.aborted) {
      try { await handle.signal('SIGINT') } catch { /* ignore */ }
      return {
        ok: false, status: 'cancelled', runId: null, finalText: '', error: '已取消',
        elapsedMs: Date.now() - startedAt, logPath: files.logPath,
        terminalId, terminalName: TERMINAL_NAME,
      }
    }
    if (existsSync(files.statusPath)) {
      try {
        const res = JSON.parse(readFileSync(files.statusPath, 'utf8'))
        return {
          ...res,
          elapsedMs: res.elapsedMs ?? (Date.now() - startedAt),
          logPath: files.logPath,
          terminalId,
          terminalName: TERMINAL_NAME,
        }
      } catch { /* still being written; retry */ }
    }
    // If the terminal exited (e.g. user closed it) before writing status, stop waiting.
    if (!terminalRunning(handle)) {
      if (existsSync(files.statusPath)) continue
      state.terminal = undefined
      state.terminalId = undefined
      return {
        ok: false, status: 'failed', runId: null, finalText: '',
        error: 'Saturn 终端已退出（可能被关闭），未拿到运行结果',
        elapsedMs: Date.now() - startedAt, logPath: files.logPath,
        terminalId, terminalName: TERMINAL_NAME,
      }
    }
    await sleep(pollMs, job.abort?.signal)
  }
  try { await handle.signal('SIGINT') } catch { /* ignore */ }
  return {
    ok: false, status: 'timeout', runId: null, finalText: '',
    error: `Saturn 运行超过 ${Math.round((cfg.timeoutMs + 30000) / 1000)}s 未返回，已发送 SIGINT`,
    elapsedMs: Date.now() - startedAt, logPath: files.logPath,
    terminalId, terminalName: TERMINAL_NAME,
  }
}

/* ------------------------------------------------------------------ */
/* Background fallback path                                           */
/* ------------------------------------------------------------------ */

function runSaturnBackground(opts) {
  const { cwd, prompt, mode, permissionMode, timeoutMs, bin, signal, logDir } = opts
  return new Promise((resolve) => {
    let settled = false
    let killTimer = null
    let onAbort = null
    const startedAt = Date.now()
    let logPath = ''
    let logStream = null
    const finish = (result) => {
      if (settled) return
      settled = true
      if (killTimer) clearTimeout(killTimer)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      try { logStream?.end() } catch { /* ignore */ }
      resolve({ elapsedMs: Date.now() - startedAt, logPath, ...result })
    }

    let child
    try {
      mkdirSync(logDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      logPath = path.join(logDir, `run-${stamp}-${randomUUID().slice(0, 8)}.jsonl`)
      logStream = createWriteStream(logPath, { flags: 'a' })
      const env = { ...process.env }
      if (bin.includes(path.sep) || bin.includes('/')) prependPath(env, path.dirname(bin))
      const promptPath = `${logPath}.prompt.txt`
      writeFileSync(promptPath, prompt, 'utf8')
      const args = buildSaturnArgs({ promptPath, mode, permissionMode, timeoutMs })
      child = spawnSaturn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      finish({
        ok: false,
        status: 'failed',
        runId: null,
        finalText: '',
        error: `无法启动 saturn：${error?.message || String(error)}`,
      })
      return
    }

    let runId = null
    let finalStatus = null
    let stdoutBuf = ''
    let stderrTail = ''
    const assistantTexts = []
    const errors = []

    const handleLine = (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let frame
      try { frame = JSON.parse(trimmed) } catch { return }
      if (!frame || typeof frame !== 'object') return
      if (frame.type === 'submitted' && frame.result?.runId) runId = frame.result.runId
      if (frame.type === 'progress' && Array.isArray(frame.result?.events)) {
        for (const ev of frame.result.events) {
          if (ev?.type === 'message.assistant.added' && typeof ev.text === 'string' && ev.text.trim()) {
            assistantTexts.push(ev.text)
          }
        }
      }
      if (frame.type === 'result') {
        if (frame.result?.runId) runId = frame.result.runId
        if (frame.result?.status) finalStatus = frame.result.status
      }
      if (frame.ok === false && frame.error) {
        const detail = frame.error.detail ? `: ${frame.error.detail}` : ''
        errors.push(`${frame.error.code || 'ERROR'}${detail}`)
        if (frame.type === 'timeout') finalStatus = 'timeout'
      }
    }

    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString('utf8')
      try { logStream.write(text) } catch { /* ignore */ }
      stdoutBuf += text
      let idx
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx)
        stdoutBuf = stdoutBuf.slice(idx + 1)
        handleLine(line)
      }
    })
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString('utf8')
      try { logStream.write(text) } catch { /* ignore */ }
      stderrTail = (stderrTail + text).slice(-4000)
    })

    onAbort = () => {
      terminateChild(child)
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    killTimer = setTimeout(() => {
      errors.push(`saturn 运行超过 ${Math.round((timeoutMs + 30000) / 1000)}s 未返回，已终止`)
      onAbort()
    }, timeoutMs + 30000)
    killTimer.unref?.()

    child.on('error', (error) => {
      finish({
        ok: false,
        status: 'failed',
        runId,
        finalText: assistantTexts.at(-1) || '',
        error: `无法启动 saturn：${error?.message || String(error)}`,
      })
    })
    child.on('close', (code, sig) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf)
      const status = finalStatus || (code === 0 ? 'completed' : (sig ? 'killed' : 'failed'))
      const ok = status === 'completed'
      let error = errors.length > 0 ? errors.join('; ') : ''
      if (!ok && !error) {
        error = `saturn 退出码 ${code}${sig ? `（信号 ${sig}）` : ''}`
          + (stderrTail.trim() ? `；stderr: ${stderrTail.trim().slice(-500)}` : '')
      }
      finish({ ok, status, runId, finalText: assistantTexts.at(-1) || '', error })
    })
  })
}

/* ------------------------------------------------------------------ */
/* Settings HTTP routes for the Web UI                                 */
/* ------------------------------------------------------------------ */

const SETTINGS_ROUTE = '/dsh-saturn-ctf'
const MAX_REQUEST_BODY = 64 * 1024
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/
const PROVIDER_PROTOCOLS = ['openai-responses', 'openai-chat', 'anthropic', 'gemini']

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_REQUEST_BODY) return { tooLarge: true }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return { value: {} }
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return { invalid: true }
    return { value }
  } catch {
    return { invalid: true }
  }
}

function parseLastJsonFrame(text) {
  const lines = String(text ?? '').split('\n').map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const value = JSON.parse(lines[i])
      if (value && typeof value === 'object') return value
    } catch { /* not a JSON frame */ }
  }
  return null
}

function runSaturnCli(bin, args, options = {}) {
  const { cwd, input, timeoutMs = 120000 } = options
  return new Promise((resolve) => {
    let child
    try {
      child = spawnSaturn(bin, args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error?.message ?? error) })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      terminateChild(child)
      finish({ code: -1, stdout, stderr: `${stderr}\nsaturn CLI timed out` })
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8') })
    child.on('error', (error) => finish({ code: -1, stdout, stderr: `${stderr}${error?.message ?? error}` }))
    child.on('close', (code) => finish({ code: code ?? -1, stdout, stderr }))
    if (input !== undefined) {
      try { child.stdin?.write(input) } catch { /* ignore */ }
    }
    try { child.stdin?.end() } catch { /* ignore */ }
  })
}

function redactSecret(text, secret) {
  let out = String(text ?? '')
  if (typeof secret === 'string' && secret.length >= 4) out = out.split(secret).join('***')
  return out
}

function cliErrorDetail(result, frame) {
  const detail = frame?.error?.detail || frame?.error?.code || result.stderr.trim() || `saturn exited with code ${result.code}`
  return String(detail)
}

async function readSaturnState(bin, cwd) {
  const list = await runSaturnCli(bin, ['provider', 'list', '--json'], { cwd, timeoutMs: 30000 })
  const listFrame = parseLastJsonFrame(list.stdout)
  if (!listFrame || listFrame.ok !== true) {
    return { ok: false, error: cliErrorDetail(list, listFrame) }
  }
  const entries = Array.isArray(listFrame.result) ? listFrame.result : []
  const providers = entries.map(entry => ({
    id: entry.id,
    profile: entry.profile,
    model: entry.model,
    configured: entry.configured === true,
    selected: entry.selected === true,
  }))
  const selected = providers.find(p => p.selected)
  // `config show` only carries host profiles while a Saturn host is connected;
  // the provider list above is enough for the panel either way.
  let profiles = []
  try {
    const show = await runSaturnCli(bin, ['config', 'show', '--json'], { cwd, timeoutMs: 30000 })
    const showFrame = parseLastJsonFrame(show.stdout)
    const result = showFrame?.ok === true ? showFrame.result : undefined
    if (Array.isArray(result?.host?.profiles)) {
      profiles = result.host.profiles.map(p => ({
        name: p.name,
        providerId: p.providerId,
        protocol: p.protocol,
        baseURL: p.baseURL,
        modelId: p.modelId,
        ready: p.ready === true,
      }))
    }
  } catch { /* optional */ }
  return {
    ok: true,
    providers,
    profiles,
    defaultProfile: selected?.profile ?? null,
    saturnHome: null,
  }
}

function normalizeProviderRequest(body) {
  const provider = String(body.provider ?? '').trim()
  const baseUrl = String(body.baseUrl ?? '').trim()
  const protocol = String(body.protocol ?? '').trim()
  const models = Array.isArray(body.models) ? body.models.map(m => String(m).trim()).filter(Boolean) : []
  const defaultModel = String(body.defaultModel ?? '').trim()
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
  const makeDefault = body.makeDefault !== false
  if (!PROVIDER_ID_PATTERN.test(provider) || provider.length > 64) return { error: 'provider id must be letters, digits, "-" or "_", at most 64 characters' }
  let parsed
  try { parsed = new URL(baseUrl) } catch { return { error: 'base URL is not a valid URL' } }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { error: 'base URL must start with http:// or https://' }
  if (!PROVIDER_PROTOCOLS.includes(protocol)) return { error: `protocol must be one of ${PROVIDER_PROTOCOLS.join(' / ')}` }
  if (models.length === 0) return { error: 'at least one model id is required' }
  if (models.length > 50) return { error: 'too many models' }
  for (const model of models) {
    if (model.length > 200 || /[\u0000-\u001f\u007f]/.test(model)) return { error: 'invalid model id' }
  }
  if (defaultModel !== '' && !models.includes(defaultModel)) return { error: 'default model must be one of the listed models' }
  if (apiKey !== '' && (/[\u0000-\u001f\u007f]/.test(apiKey) || apiKey.includes('\n'))) return { error: 'API key must be a single line' }
  if (apiKey.length > 4096) return { error: 'API key is too long' }
  return { provider, baseUrl, protocol, models, defaultModel, apiKey, makeDefault }
}

async function saveSaturnProvider(bin, cwd, body) {
  const input = normalizeProviderRequest(body)
  if (input.error) return { ok: false, error: input.error }
  const args = [
    'provider', 'add', input.provider,
    '--name', input.provider,
    '--base-url', input.baseUrl,
    '--protocol', input.protocol,
    '--models', input.models.join(','),
    '--no-probe',
    '--json',
  ]
  if (input.makeDefault) args.push('--default', input.defaultModel || input.models[0])
  let stdin
  if (input.apiKey !== '') {
    args.push('--api-key-stdin')
    stdin = input.apiKey
  } else {
    const key = `SATURN_PROVIDER_${input.provider.toUpperCase().replaceAll('-', '_')}_API_KEY`
    args.push('--credential-ref', `env:${key}`)
  }
  const result = await runSaturnCli(bin, args, { cwd, input: stdin, timeoutMs: 60000 })
  const frame = parseLastJsonFrame(result.stdout)
  if (!frame || frame.ok !== true) {
    return { ok: false, error: redactSecret(cliErrorDetail(result, frame), input.apiKey) }
  }
  return {
    ok: true,
    provider: frame.result?.provider ?? input.provider,
    models: frame.result?.models ?? input.models,
    defaultModel: input.makeDefault ? (input.defaultModel || input.models[0]) : undefined,
  }
}

async function testSaturnProfile(bin, cwd, profile) {
  if (typeof profile !== 'string' || profile.trim() === '') return { ok: false, error: 'profile is required' }
  const result = await runSaturnCli(bin, ['provider', 'test', profile.trim(), '--json'], { cwd, timeoutMs: 120000 })
  const frame = parseLastJsonFrame(result.stdout)
  if (!frame || frame.ok !== true) return { ok: false, error: cliErrorDetail(result, frame) }
  return { ok: true, profile: frame.result?.profile ?? profile.trim() }
}

async function useSaturnProfile(bin, cwd, profile) {
  if (typeof profile !== 'string' || profile.trim() === '') return { ok: false, error: 'profile is required' }
  const result = await runSaturnCli(bin, ['provider', 'use', profile.trim(), '--json'], { cwd, timeoutMs: 30000 })
  const frame = parseLastJsonFrame(result.stdout)
  if (!frame || frame.ok !== true) return { ok: false, error: cliErrorDetail(result, frame) }
  return { ok: true, profile: frame.result?.profile ?? profile.trim() }
}

function registerSettingsRoutes(ctx, binPath) {
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.webServer
    if (!webServer || typeof webServer.register !== 'function') return
    // Prefer the Host's current directory (where the user opened DSH) over
    // the daemon's own cwd, so Saturn reads the same workspace config.
    const resolveCwd = () => {
      const workingDirectory = ctx.get('workingDirectory')
      const dir = workingDirectory?.defaultDirectory
      return typeof dir === 'string' && dir !== '' ? dir : process.cwd()
    }
    const register = (route) => webCtx.effect(() => webServer.register(route), `saturn-ctf: ${route.path}`)
    const isOwner = (peer) => peer?.principal?.kind === 'owner'
    const methodNotAllowed = (res, allow) => {
      res.setHeader('allow', allow)
      res.statusCode = 405
      res.end()
    }
    const postRoute = (suffix, handler) => register({
      kind: 'exact',
      path: `${SETTINGS_ROUTE}/${suffix}`,
      auth: 'required',
      handler: async (req, res, peer) => {
        if (!isOwner(peer)) return sendJson(res, 403, { ok: false, error: 'owner access required' })
        if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
        const essence = String(req.headers?.['content-type'] ?? '').split(';', 1)[0]?.trim().toLowerCase()
        if (essence !== 'application/json') return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
        const parsed = await readJsonBody(req)
        if (parsed.tooLarge) return sendJson(res, 413, { ok: false, error: 'request body is too large' })
        if (parsed.invalid) return sendJson(res, 400, { ok: false, error: 'request body must be a JSON object' })
        try {
          sendJson(res, 200, await handler(parsed.value))
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })

    register({
      kind: 'exact',
      path: `${SETTINGS_ROUTE}/state`,
      auth: 'required',
      handler: async (req, res, peer) => {
        if (!isOwner(peer)) return sendJson(res, 403, { ok: false, error: 'owner access required' })
        if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
        try {
          sendJson(res, 200, await readSaturnState(binPath, resolveCwd()))
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    postRoute('provider', async (body) => {
      const saved = await saveSaturnProvider(binPath, resolveCwd(), body)
      if (!saved.ok) return saved
      const state = await readSaturnState(binPath, resolveCwd())
      return { ...saved, state: state.ok ? state : undefined }
    })
    postRoute('test', async (body) => testSaturnProfile(binPath, resolveCwd(), body.profile))
    postRoute('default', async (body) => useSaturnProfile(binPath, resolveCwd(), body.profile))
  })
}

/* ------------------------------------------------------------------ */
/* Plugin                                                             */
/* ------------------------------------------------------------------ */

const STATES = new Map()

function getState(agentId) {
  let state = STATES.get(agentId)
  if (!state) {
    state = { queue: [], running: null, handled: new Set(), disposed: false, terminal: undefined, terminalId: undefined, cwd: process.cwd() }
    STATES.set(agentId, state)
  }
  return state
}

export function apply(ctx, config) {
  const cfg = resolveConfig(config)
  const binPath = resolveSaturnBin(cfg.saturnBin)
  const logDir = path.join(homedir(), '.dsh', 'saturn-ctf', 'runs')
  const patterns = [...DEFAULT_PATTERNS]
  for (const source of cfg.extraKeywords) {
    if (typeof source !== 'string' || source.trim() === '') continue
    try {
      patterns.push(new RegExp(source, 'i'))
    } catch (error) {
      ctx.logger?.warn?.(`saturn-ctf: invalid extraKeywords pattern "${source}": ${error?.message}`)
    }
  }

  const trimHandled = (state) => {
    while (state.handled.size > 500) {
      const first = state.handled.values().next().value
      state.handled.delete(first)
    }
  }

  const deliver = (agent, job, res) => {
    const text = formatReport(job, res)
    const message = {
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: {
        kind: 'saturn-ctf',
        form: 'notice',
        summary: res.ok ? 'Saturn 任务完成，结果已回报' : `Saturn 任务${res.status}，结果已回报`,
      },
    }
    try {
      agent.followup(message)
    } catch (error) {
      ctx.logger?.warn?.(`saturn-ctf: followup failed: ${error?.message}`)
    }
  }

  const runJob = async (job) => {
    const state = getState(job.agent.id)
    state.cwd = job.cwd
    if (cfg.visibleTerminal) {
      try {
        const res = await runInVisibleTerminal(ctx, job.agent, job, cfg, binPath, logDir)
        if (res) return res
      } catch (error) {
        ctx.logger?.warn?.(`saturn-ctf: visible terminal run failed, falling back: ${error?.message}`)
      }
    }
    return runSaturnBackground({
      cwd: job.cwd,
      prompt: job.prompt,
      mode: cfg.mode,
      permissionMode: cfg.permissionMode,
      timeoutMs: cfg.timeoutMs,
      bin: binPath,
      signal: job.abort?.signal,
      logDir,
    })
  }

  const pump = (state) => {
    if (state.disposed || state.running) return
    const job = state.queue.shift()
    if (!job) return
    state.running = job
    job.abort = new AbortController()
    runJob(job).then((res) => {
      if (state.running === job) state.running = null
      if (state.disposed) return
      deliver(job.agent, job, res)
      pump(state)
    })
  }

  const enqueue = (agent, prompt) => {
    const state = getState(agent.id)
    const busy = Boolean(state.running) || state.queue.length > 0
    const cwd = agent.session?.header?.cwd || process.cwd()
    state.queue.push({ agent, prompt, cwd })
    pump(state)
    return busy
  }

  ctx.effect(() => () => {
    for (const state of STATES.values()) {
      state.disposed = true
      state.queue = []
      try { state.running?.abort?.abort() } catch { /* ignore */ }
    }
    STATES.clear()
  }, 'saturn-ctf: dispose')

  ctx.on('agent/disposed', ({ agent }) => {
    const state = STATES.get(agent.id)
    if (!state) return
    state.disposed = true
    state.queue = []
    try { state.running?.abort?.abort() } catch { /* ignore */ }
    STATES.delete(agent.id)
  })

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    if (!cfg.autoTrigger || payload.signal?.aborted) return decision
    const agent = payload.agent
    if (!cfg.includeSubagents && agent.session?.header?.origin === 'subagent') return decision

    const state = getState(agent.id)
    const notices = []
    for (const message of decision.messages) {
      if (!message || message.source?.kind !== 'user') continue
      if (state.handled.has(message.id)) continue
      const text = messageText(message)
      if (!text.trim()) continue
      const hit = matchText(text, patterns)
      if (!hit) continue
      state.handled.add(message.id)
      trimHandled(state)
      const queued = enqueue(agent, text)
      const visible = cfg.visibleTerminal && hasVisibleTerminal(ctx)
      const where = visible
        ? `在侧边栏的「${TERMINAL_NAME}」终端里运行`
        : '在后台运行（可视化终端未启用或不可用）'
      notices.push({
        id: randomUUID(),
        role: 'user',
        content: [{
          type: 'text',
          text: `[saturn-ctf] 已自动把这条 CTF/渗透测试相关请求${queued ? '排队' : ''}派发给 Saturn（模式 ${cfg.mode}），${where}（命中关键词：${hit}）。不要自行解题或重复派发；Saturn 完成后结果会自动注入本会话，届时向用户汇报。`,
        }],
        source: { kind: 'saturn-ctf', form: 'notice', summary: visible ? `已派发给 Saturn（${cfg.mode}），侧边栏终端查看进度` : `已派发给 Saturn（${cfg.mode}），后台运行` },
      })
    }
    if (notices.length === 0) return decision
    return { ...decision, messages: [...decision.messages, ...notices] }
  })

  ctx.tools.register({
    name: 'saturn_ctf',
    description: '把 CTF 题目、渗透测试或漏洞利用任务交给本机的 Saturn 运行时（ctf@1 模式，Docker 沙箱）执行并等待结果。若会话侧边栏终端服务可用，任务会在「Saturn CTF」可见终端里运行，方便实时查看进度；否则自动在后台运行。返回 Saturn 的最终结论、运行状态和日志路径。',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '交给 Saturn 的完整任务描述：题目/附件路径、目标地址、期望产出（flag、利用结果等）。' },
        mode: { type: 'string', description: `Saturn Mode，默认 ${cfg.mode}。` },
        timeout_ms: { type: 'number', description: `Saturn 运行超时（毫秒），默认 ${cfg.timeoutMs}。` },
      },
      required: ['task'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          status: { type: 'string' },
          run_id: { type: 'string' },
          text: { type: 'string' },
          log_path: { type: 'string' },
          terminal_id: { type: 'string' },
        },
        required: ['ok', 'status', 'text'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    host: 'independent',
    async execute(args, exec) {
      const agent = exec?.agent
      const cwd = agent?.session?.header?.cwd || process.cwd()
      const timeoutMs = Number.isFinite(args?.timeout_ms) && args.timeout_ms > 0 ? args.timeout_ms : cfg.timeoutMs
      const mode = typeof args?.mode === 'string' && args.mode.trim() !== '' ? args.mode.trim() : cfg.mode
      const prompt = String(args?.task ?? '')
      const localCfg = { ...cfg, mode, timeoutMs }
      const job = { agent, prompt, cwd, abort: new AbortController() }
      if (agent) getState(agent.id).cwd = cwd
      const onAbort = () => job.abort.abort()
      if (exec?.signal) {
        if (exec.signal.aborted) job.abort.abort()
        else exec.signal.addEventListener('abort', onAbort, { once: true })
      }
      let res = null
      if (agent && localCfg.visibleTerminal) {
        try {
          res = await runInVisibleTerminal(ctx, agent, job, localCfg, binPath, logDir)
        } catch (error) {
          ctx.logger?.warn?.(`saturn-ctf: visible terminal run failed, falling back: ${error?.message}`)
        }
      }
      if (!res) {
        res = await runSaturnBackground({
          cwd, prompt, mode, permissionMode: cfg.permissionMode, timeoutMs,
          bin: binPath, signal: exec?.signal, logDir,
        })
      }
      if (exec?.signal) exec.signal.removeEventListener('abort', onAbort)
      const value = { ok: res.ok, status: res.status, text: formatReport({ prompt }, res) }
      if (res.runId) value.run_id = res.runId
      if (res.logPath) value.log_path = res.logPath
      if (res.terminalId) value.terminal_id = res.terminalId
      return value
    },
  })

  registerSettingsRoutes(ctx, binPath)

}
