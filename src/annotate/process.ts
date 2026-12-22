import { createConnection } from 'net'
import { openSync, closeSync, existsSync } from 'fs'
import { mkdir, lstat, readlink } from 'fs/promises'
import { spawn } from 'child_process'
import { join, resolve } from 'path'
import { homedir } from 'os'
import { BRIDGE_IMPL, PROTOCOL, getBuildHash } from './paths'
import { readJsonSafe, removeSafe, type BridgeInfo } from './store'

export interface BridgeStatusResponse {
  ok: boolean
  protocol: number
  build: string
  impl?: string
  deny: string[]
  listening: { name: string; cwd?: string | null; since?: string | null; working?: string }[]
  working: { id: string; session?: string | null }[]
  queued: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Safely test if a PID is alive (in Node.js `process.kill(pid, 0)` does NOT send Ctrl+C on Windows).
 */
export function isProcessAlive(pid: number | undefined | null): boolean {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    // EPERM means the process exists but belongs to another user
    return code === 'EPERM'
  }
}

export function terminatePid(pid: number | undefined | null): void {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    // Ignore ESRCH / EPERM
  }
}

export function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const sock = createConnection({ host: '127.0.0.1', port })
    const timer = setTimeout(() => {
      sock.destroy()
      resolvePromise(false)
    }, 1000)

    sock.once('connect', () => {
      clearTimeout(timer)
      sock.destroy()
      resolvePromise(true)
    })
    sock.once('error', () => {
      clearTimeout(timer)
      resolvePromise(false)
    })
  })
}

export async function probeBridge(port: number): Promise<BridgeStatusResponse | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2000)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, {
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!res.ok) return null
    return (await res.json()) as BridgeStatusResponse
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function stopBridge(home: string, port: number): Promise<boolean> {
  const infoPath = join(home, 'bridge.json')
  const info = await readJsonSafe<BridgeInfo | null>(infoPath, null)
  const pid = info?.pid

  if (!pid || !isProcessAlive(pid) || !(await isPortOpen(port))) {
    // Nothing holds the port -> stale bridge.json (never signal an unrelated PID)
    if (pid) await removeSafe(infoPath)
    return false
  }

  terminatePid(pid)
  for (let i = 0; i < 50; i++) {
    if (!isProcessAlive(pid)) break
    await sleep(100)
  }

  const latest = await readJsonSafe<BridgeInfo | null>(infoPath, null)
  if (latest?.pid === pid) {
    await removeSafe(infoPath)
  }
  return true
}

/**
 * Resolve the CLI entrypoint (`dist/index.js`) to spawn the detached background bridge.
 */
function resolveCliEntry(): string {
  const candidates = [
    process.argv[1] && process.argv[1].endsWith('.js') ? resolve(process.argv[1]) : '',
    resolve(__dirname, 'index.js'),
    resolve(__dirname, '..', 'dist', 'index.js'),
    resolve(__dirname, '..', '..', 'dist', 'index.js'),
    resolve(process.cwd(), 'dist', 'index.js'),
  ].filter(Boolean)

  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  throw new Error('Could not locate dotai CLI entry (dist/index.js) to start background bridge')
}

export interface EnsureBridgeResult {
  started: boolean
  replacedPid?: number
  reusedPython?: boolean
}

/**
 * Ensure the bridge is running on `port` and speaks `PROTOCOL`.
 * - Reuses an already-running bridge with matching Node build.
 * - Reuses a running Python bridge speaking PROTOCOL=1 instead of fighting over the port (unless replacePython is true).
 * - Replaces older/incompatible bridges safely (only when bridge.json PID is alive AND port is open).
 */
export async function ensureBridge(
  home: string,
  port: number,
  opts: { replacePython?: boolean; onLog?: (msg: string) => void } = {}
): Promise<EnsureBridgeResult> {
  const build = getBuildHash()
  const infoPath = join(home, 'bridge.json')
  const p = await probeBridge(port)

  if (p && p.protocol === PROTOCOL) {
    if (p.build === build && p.impl === BRIDGE_IMPL) {
      return { started: false }
    }
    // Check if an existing Python bridge (no impl: 'node') is running with valid protocol
    const info = await readJsonSafe<BridgeInfo | null>(infoPath, null)
    const isPythonBridge = p.impl !== BRIDGE_IMPL && info?.impl !== BRIDGE_IMPL
    if (isPythonBridge && !opts.replacePython) {
      return { started: false, reusedPython: true }
    }
  }

  const info = await readJsonSafe<BridgeInfo | null>(infoPath, null)
  let replacedPid: number | undefined
  if (
    info?.pid &&
    (info.protocol !== PROTOCOL || info.build !== build || info.impl !== BRIDGE_IMPL) &&
    isProcessAlive(info.pid) &&
    (await isPortOpen(port))
  ) {
    opts.onLog?.(`Replacing the older UI Annotate bridge (pid ${info.pid}).`)
    replacedPid = info.pid
    await stopBridge(home, port)
  }

  await mkdir(home, { recursive: true })
  const logPath = join(home, 'bridge.log')
  const cliEntry = resolveCliEntry()
  const logFd = openSync(logPath, 'a')

  try {
    const child = spawn(process.execPath, [cliEntry, 'annotate', '_serve'], {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        UI_ANNOTATE_HOME: home,
        UI_ANNOTATE_PORT: String(port),
        DOTAI_NO_UPDATE_CHECK: '1',
      },
    })
    child.unref()
  } finally {
    closeSync(logFd)
  }

  for (let i = 0; i < 50; i++) {
    await sleep(100)
    const probed = await probeBridge(port)
    if (probed && probed.protocol === PROTOCOL && probed.build === build) {
      return { started: true, replacedPid }
    }
  }

  throw new Error(
    `The UI Annotate bridge did not start on port ${port}; is another process holding it? See ${logPath}`
  )
}

export interface LegacyPythonDetection {
  launchers: string[]
  globalSkillLinks: string[]
  runningPythonBridge: boolean
}

/**
 * Detect standalone Python `ui-annotate` installations (launchers, global skill links, running bridge).
 */
export async function detectLegacyPythonInstall(
  home: string,
  port: number,
  userHome: string = homedir()
): Promise<LegacyPythonDetection> {
  const launchers: string[] = []
  const binDir = process.env.UI_ANNOTATE_BIN_DIR || join(userHome, '.local', 'bin')
  for (const name of ['ui-annotate', 'ui-annotate.cmd']) {
    const p = join(binDir, name)
    if (existsSync(p)) launchers.push(p)
  }

  const globalSkillLinks: string[] = []
  for (const rel of [
    join('.claude', 'skills', 'ui-annotate'),
    join('.gemini', 'config', 'skills', 'ui-annotate'),
  ]) {
    const p = join(userHome, rel)
    try {
      const s = await lstat(p)
      if (s.isSymbolicLink()) {
        const target = await readlink(p)
        // Flag if pointing outside dotai project (standalone ui-annotate checkout)
        if (target) globalSkillLinks.push(p)
      }
    } catch {
      // Not present
    }
  }

  let runningPythonBridge = false
  const probed = await probeBridge(port)
  if (probed && probed.protocol === PROTOCOL && probed.impl !== BRIDGE_IMPL) {
    const info = await readJsonSafe<BridgeInfo | null>(join(home, 'bridge.json'), null)
    if (info?.impl !== BRIDGE_IMPL) runningPythonBridge = true
  }

  return { launchers, globalSkillLinks, runningPythonBridge }
}
