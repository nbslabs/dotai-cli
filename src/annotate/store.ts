import { readFile, writeFile, rename, unlink, mkdir, readdir, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { randomBytes } from 'crypto'
import { BATCH_RE, FRESH_SECONDS, nowIso } from './paths'
import { isProcessAlive } from './process'

export interface AnnotateUserConfig {
  deny?: string[]
}

export interface BatchState {
  id: string
  created: string
  updated: string
  state: 'queued' | 'working' | 'done' | 'failed'
  count: number
  url?: string | null
  summary: string | null
  progress?: string | null
  session: string | null
}

export interface SessionRecord {
  name: string
  cwd?: string | null
  pid?: number
  since?: string | null
  lastSeen?: string
  working?: string
}

export interface BridgeInfo {
  pid?: number
  port?: number
  protocol?: number
  build?: string
  impl?: string
  since?: string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function readJsonSafe<T>(filePath: string, defaultValue: T): Promise<T> {
  for (let i = 0; i < 5; i++) {
    try {
      const raw = await readFile(filePath, 'utf-8')
      return JSON.parse(raw) as T
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (code === 'EPERM' || code === 'EBUSY') {
        await sleep(20)
        continue
      }
      return defaultValue
    }
  }
  return defaultValue
}

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8')

  for (let i = 0; i < 20; i++) {
    try {
      await rename(tmp, filePath)
      return
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if ((code === 'EPERM' || code === 'EBUSY') && i < 19) {
        await sleep(50)
        continue
      }
      await removeSafe(tmp)
      throw err
    }
  }
}

export async function removeSafe(filePath: string): Promise<void> {
  try {
    await unlink(filePath)
  } catch {
    // Ignore ENOENT / EPERM
  }
}

export async function readAnnotateConfig(home: string): Promise<AnnotateUserConfig> {
  return (await readJsonSafe<AnnotateUserConfig | null>(join(home, 'config.json'), {})) || {}
}

export async function getDenyList(home: string): Promise<string[]> {
  const cfg = await readAnnotateConfig(home)
  if (!Array.isArray(cfg.deny)) return []
  return cfg.deny.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
}

export function matchDeniedHost(host: string | null | undefined, deny: string[]): string | null {
  const h = (host || '').toLowerCase()
  if (!h) return null
  for (const p of deny) {
    if (p.startsWith('*.')) {
      const base = p.slice(2)
      if (h === base || h.endsWith(`.${base}`)) return p
    } else if (h === p) {
      return p
    }
  }
  return null
}

export function batchDir(home: string, bid: string): string {
  return join(home, 'batches', bid)
}

export async function readBatchState(home: string, bid: string): Promise<BatchState | null> {
  if (!bid || !BATCH_RE.test(bid)) return null
  return readJsonSafe<BatchState | null>(join(batchDir(home, bid), 'state.json'), null)
}

export async function setBatchState(
  home: string,
  bid: string,
  fields: Partial<BatchState>
): Promise<BatchState> {
  const existing = (await readBatchState(home, bid)) || ({ id: bid } as BatchState)
  const next: BatchState = {
    ...existing,
    ...fields,
    updated: nowIso(),
  }
  await writeJsonAtomic(join(batchDir(home, bid), 'state.json'), next)
  return next
}

export async function listBatches(home: string): Promise<BatchState[]> {
  const root = join(home, 'batches')
  let dirs: string[]
  try {
    dirs = await readdir(root)
  } catch {
    return []
  }

  const out: BatchState[] = []
  for (const d of dirs) {
    if (!BATCH_RE.test(d)) continue
    const st = await readJsonSafe<BatchState | null>(join(root, d, 'state.json'), null)
    if (st) out.push(st)
  }

  return out.sort((a, b) => (a.created || '').localeCompare(b.created || ''))
}

export function isSessionFresh(session: SessionRecord | null | undefined): boolean {
  if (!session?.lastSeen) return false
  const ts = Date.parse(session.lastSeen)
  if (!Number.isFinite(ts)) return false
  return (Date.now() - ts) / 1000 <= FRESH_SECONDS
}

export async function listActiveSessions(home: string): Promise<SessionRecord[]> {
  const dir = join(home, 'sessions')
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }

  const out: SessionRecord[] = []
  for (const f of files) {
    const rec = await readJsonSafe<SessionRecord | null>(join(dir, f), null)
    if (!rec || !isSessionFresh(rec)) continue
    if (rec.pid && !isProcessAlive(rec.pid)) continue
    out.push({ name: rec.name, cwd: rec.cwd ?? null, since: rec.since ?? null })
  }

  return out.sort((a, b) => (b.since || '').localeCompare(a.since || ''))
}

export async function getBatchStateMtimeMs(home: string, bid: string): Promise<number> {
  try {
    const s = await stat(join(batchDir(home, bid), 'state.json'))
    return s.mtimeMs
  } catch {
    return 0
  }
}
