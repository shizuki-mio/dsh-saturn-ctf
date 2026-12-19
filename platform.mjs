/**
 * Cross-platform helpers for launching the Saturn CLI.
 *
 * On Windows the `saturn` command installed by npm is a `.cmd` shim, which
 * Node cannot spawn directly (ENOENT / EINVAL). This module wraps batch
 * shims in `cmd.exe /d /s /c`, keeps stdin piping intact (the API key is sent
 * over stdin), and provides a process-tree kill that works on both platforms.
 */
import { spawn } from 'node:child_process'
import path from 'node:path'

export const isWindows = process.platform === 'win32'

/** Quote one argument for a `cmd.exe` command line. */
export function quoteCmdArg(value) {
  const text = String(value)
  if (text === '') return '""'
  return `"${text.replace(/"/g, '""')}"`
}

/**
 * Build spawn arguments for the Saturn executable.
 *
 * @param {string} bin - executable path or bare command name.
 * @param {string[]} args - arguments passed to saturn.
 * @param {object} [options] - extra spawn options.
 * @returns {{ command: string, args: string[], options: object }}
 */
export function saturnSpawn(bin, args, options = {}) {
  if (!isWindows) return { command: bin, args, options }
  const ext = path.extname(bin).toLowerCase()
  const needsShell = ext === '.cmd' || ext === '.bat' || ext === ''
  if (!needsShell) return { command: bin, args, options }
  const commandLine = [bin, ...args].map(quoteCmdArg).join(' ')
  return {
    command: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${commandLine}"`],
    options: { ...options, windowsVerbatimArguments: true, windowsHide: true },
  }
}

/** Spawn Saturn with the platform-appropriate wrapper. */
export function spawnSaturn(bin, args, options = {}) {
  const plan = saturnSpawn(bin, args, options)
  return spawn(plan.command, plan.args, plan.options)
}

/**
 * Terminate a child process and, on Windows, its whole process tree.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {number} [graceMs] - delay before SIGKILL on POSIX.
 */
export function terminateChild(child, graceMs = 5000) {
  if (!child || child.exitCode !== null || child.killed) return
  if (isWindows) {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch { /* ignore */ }
    try { child.kill() } catch { /* ignore */ }
    return
  }
  try { child.kill('SIGTERM') } catch { /* ignore */ }
  const hard = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* ignore */ } }, graceMs)
  hard.unref?.()
}

/** Put a directory at the front of PATH (Windows env keys are case-insensitive). */
export function prependPath(env, dir) {
  if (!dir) return env
  const key = Object.keys(env).find(name => name.toLowerCase() === 'path') || 'PATH'
  const current = env[key] || ''
  const parts = current.split(path.delimiter)
  if (!parts.includes(dir)) env[key] = dir + path.delimiter + current
  return env
}
