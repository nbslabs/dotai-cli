import { existsSync, readFileSync } from 'fs'
import { createHash } from 'crypto'
import { homedir } from 'os'
import { join, resolve, basename } from 'path'
import { VERSION } from '../version'

export const EXTENSION_ID = 'ckdjpfjajiehcpokmcddlllgjconilje'
export const PROTOCOL = 1
export const BRIDGE_IMPL = 'node'
export const MAX_BODY = 40 * 1024 * 1024
export const MAX_SHOT = 8 * 1024 * 1024
export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const VALID_TOOLS = new Set(['comment', 'area', 'text'])
export const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const BATCH_RE = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/
export const FRESH_SECONDS = 20

let cachedExtDir: string | null = null
let cachedBuildHash: string | null = null

export function getAnnotateHome(): string {
  const raw = process.env.UI_ANNOTATE_HOME
  if (raw && raw.trim()) {
    const expanded = raw.startsWith('~') ? join(homedir(), raw.slice(1)) : raw
    return resolve(expanded)
  }
  return join(homedir(), '.ui-annotate')
}

export function getAnnotatePort(): number {
  const parsed = parseInt(process.env.UI_ANNOTATE_PORT || '4519', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 4519
}

export function getBundledExtensionDir(): string {
  if (cachedExtDir && existsSync(join(cachedExtDir, 'manifest.json'))) {
    return cachedExtDir
  }

  const candidates = [
    join(__dirname, '..', 'assets', 'ui-annotate', 'extension'),
    join(__dirname, '..', '..', 'assets', 'ui-annotate', 'extension'),
    join(process.cwd(), 'assets', 'ui-annotate', 'extension'),
  ]

  for (const dir of candidates) {
    if (existsSync(join(dir, 'manifest.json'))) {
      cachedExtDir = dir
      return dir
    }
  }

  throw new Error(
    `Could not locate bundled UI Annotate extension (checked: ${candidates.join(', ')})`
  )
}

export function getBuildHash(): string {
  if (cachedBuildHash) return cachedBuildHash
  const hash = createHash('sha1').update(`dotai-annotate:${VERSION}:${PROTOCOL}`)
  try {
    const extDir = getBundledExtensionDir()
    hash.update(readFileSync(join(extDir, 'manifest.json')))
  } catch {
    // Fallback to version+protocol hash
  }
  cachedBuildHash = hash.digest('hex').slice(0, 12)
  return cachedBuildHash
}

export function defaultSessionName(cwd: string = process.cwd()): string {
  const base = basename(cwd) || 'agent'
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 64)
  return cleaned && SESSION_RE.test(cleaned) ? cleaned : 'agent'
}

export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export function formatBatchTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}
