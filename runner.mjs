#!/usr/bin/env node
/**
 * Saturn runner used inside a visible DSH terminal.
 *
 * Usage: node runner.mjs <config.json>
 * config: { saturnBin, args: string[], logPath, statusPath }
 *
 * Runs `saturn ... --json`, appends every raw frame to logPath, prints a
 * human-readable progress stream to stdout (the terminal the user watches),
 * and writes a final status JSON to statusPath when the process exits.
 */
import { createWriteStream, readFileSync, writeFileSync } from 'node:fs'
import { spawnSaturn } from './platform.mjs'

const cfgPath = process.argv[2]
if (!cfgPath) {
  console.error('usage: node runner.mjs <config.json>')
  process.exit(2)
}
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
const startedAt = Date.now()
const logStream = createWriteStream(cfg.logPath, { flags: 'a' })

function stamp() {
  const d = new Date()
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
function line(text) {
  process.stdout.write(`${stamp()} ${text}\n`)
}

let runId = null
let finalStatus = null
let finalText = ''
const errors = []
const toolNames = new Map()

function shorten(text, max = 220) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

function describeEvent(ev) {
  const type = ev?.type
  if (!type) return null
  if (type === 'tool.call.requested') {
    const args = ev.toolArguments ?? ev.toolArgs ?? ''
    const argText = args && typeof args === 'object' ? JSON.stringify(args) : String(args)
    const name = ev.toolName ?? '?'
    if (ev.toolCallId) toolNames.set(ev.toolCallId, name)
    return `→ tool ${name}${argText && argText !== '{}' ? ` ${shorten(argText, 160)}` : ''}`
  }
  if (type === 'tool.call.started') {
    const name = ev.toolName ?? toolNames.get(ev.toolCallId) ?? 'tool'
    return `  … running ${name}`
  }
  if (type === 'tool.call.completed') {
    const name = ev.toolName ?? toolNames.get(ev.toolCallId) ?? 'tool'
    return `  ✔ ${name} done${ev.toolStatus ? ` (${ev.toolStatus})` : ''}`
  }
  if (type === 'tool.call.failed' || type === 'tool.call.rejected') {
    const name = ev.toolName ?? toolNames.get(ev.toolCallId) ?? 'tool'
    return `  ✘ ${name} failed${ev.error?.message ? `: ${shorten(ev.error.message, 160)}` : ''}`
  }
  if (type === 'tool.call.denied') return `  ✘ denied${ev.reason ? `: ${shorten(ev.reason, 160)}` : ''}`
  if (type === 'message.assistant.added') return `💬 ${shorten(ev.text, 400)}`
  if (type === 'message.user.added') return `📨 user message`
  if (type === 'step.started') return ev.step ? `  step ${ev.step.ordinal ?? ''} ${ev.step.kind ?? ''} started` : null
  if (type === 'step.completed') return ev.step ? `  step ${ev.step.ordinal ?? ''} ${ev.step.kind ?? ''} completed` : null
  if (type === 'step.failed') return `  step failed${ev.error?.code ? `: ${ev.error.code}` : ''}`
  if (type === 'turn.started') return `  turn started${ev.memberId ? ` (${ev.memberId})` : ''}`
  if (type === 'turn.completed') return `  turn completed${ev.memberId ? ` (${ev.memberId})` : ''}`
  if (type === 'run.started') return 'run started'
  if (type === 'run.completed') return 'run completed'
  if (type === 'run.failed') return `run failed${ev.error?.code ? `: ${ev.error.code}${ev.error.message ? ` ${shorten(ev.error.message, 160)}` : ''}` : ''}`
  if (type === 'model.failed') return `model failed${ev.error?.code ? `: ${ev.error.code}` : ''}${ev.error?.message ? ` ${shorten(ev.error.message, 160)}` : ''}`
  if (type === 'run.team.planned') return `team plan: ${ev.decision ?? ''}${ev.reason ? ` (${shorten(ev.reason, 120)})` : ''}`
  if (type === 'run.team.message.sent') return `team message ${ev.from ?? '?'} -> ${ev.to ?? '?'}: ${shorten(ev.text, 200)}`
  if (type === 'tool.approval.requested') return `⚠ approval requested: ${ev.approval?.toolName ?? ev.toolName ?? ''}`
  if (type === 'tool.approval.resolved') return `approval ${ev.approved === false ? 'denied' : 'granted'}`
  if (type === 'turn.interrupted') return `turn interrupted${ev.reason ? `: ${ev.reason}` : ''}`
  if (type === 'run.paused') return `run paused${ev.reason ? `: ${ev.reason}` : ''}`
  return null
}

function handleFrame(frame) {
  if (!frame || typeof frame !== 'object') return
  if (frame.type === 'submitted' && frame.result?.runId) {
    runId = frame.result.runId
    line(`▶ Saturn run submitted: ${runId}`)
    return
  }
  if (frame.type === 'progress' && frame.result) {
    if (frame.result.runId && !runId) runId = frame.result.runId
    const events = Array.isArray(frame.result.events) ? frame.result.events : []
    for (const ev of events) {
      if (ev?.type === 'message.assistant.added' && typeof ev.text === 'string' && ev.text.trim()) {
        finalText = ev.text
      }
      if (ev?.type === 'run.failed' && ev.error) errors.push(`${ev.error.code ?? 'RUN_FAILED'}${ev.error.message ? `: ${ev.error.message}` : ''}`)
      const described = describeEvent(ev)
      if (described) line(described)
    }
    if (frame.result.status) {
      const live = frame.result.liveAgents
      if (live && typeof live === 'object') {
        // print only phase transitions cheaply: skip to avoid noise
      }
    }
    return
  }
  if (frame.type === 'result' && frame.result) {
    if (frame.result.runId) runId = frame.result.runId
    if (frame.result.status) finalStatus = frame.result.status
    return
  }
  if (frame.type === 'interrupted') {
    line('■ Saturn run interrupted')
    return
  }
  if (frame.type === 'timeout') {
    errors.push('saturn exec timeout')
    finalStatus = 'timeout'
    line('■ Saturn run timed out')
    return
  }
  if (frame.ok === false && frame.error) {
    const detail = frame.error.detail ? `: ${frame.error.detail}` : ''
    errors.push(`${frame.error.code ?? 'ERROR'}${detail}`)
    line(`✘ Saturn error ${frame.error.code ?? ''}${detail}`)
  }
}

let buf = ''
function onData(chunk) {
  const text = chunk.toString('utf8')
  try { logStream.write(text) } catch { /* ignore */ }
  buf += text
  let idx
  while ((idx = buf.indexOf('\n')) >= 0) {
    const raw = buf.slice(0, idx)
    buf = buf.slice(idx + 1)
    const trimmed = raw.trim()
    if (!trimmed) continue
    try { handleFrame(JSON.parse(trimmed)) } catch { /* non-json line */ }
  }
}

const child = spawnSaturn(cfg.saturnBin, cfg.args, { cwd: cfg.cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', onData)
child.stderr.on('data', onData)
child.on('error', (error) => {
  errors.push(`cannot start saturn: ${error.message}`)
})
child.on('close', (code, signal) => {
  if (buf.trim()) {
    try { handleFrame(JSON.parse(buf.trim())) } catch { /* ignore */ }
  }
  const elapsedMs = Date.now() - startedAt
  const status = finalStatus || (code === 0 ? 'completed' : signal ? 'killed' : 'failed')
  const ok = status === 'completed'
  let error = errors.join('; ')
  if (!ok && !error) error = `saturn exit code ${code}${signal ? ` (${signal})` : ''}`
  const out = { ok, status, runId, finalText, error, exitCode: code, signal, elapsedMs }
  if (finalText.trim()) {
    line('')
    line('===== Saturn final answer =====')
    process.stdout.write(`${finalText.trim()}\n`)
    line('==============================')
  }
  line(ok ? '■ Saturn run completed' : `■ Saturn run ended: ${status}${error ? ` (${error})` : ''}`)
  try { logStream.end() } catch { /* ignore */ }
  // Write the status last so the plugin reports only after the terminal printed the summary.
  try { writeFileSync(cfg.statusPath, JSON.stringify(out)) } catch (e) { line(`failed to write status: ${e.message}`) }
  process.exit(code ?? (ok ? 0 : 1))
})
