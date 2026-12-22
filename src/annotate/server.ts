import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'http'
import { mkdir } from 'fs/promises'
import { join } from 'path'
import {
  BRIDGE_IMPL,
  EXTENSION_ID,
  MAX_BODY,
  PROTOCOL,
  getBuildHash,
  nowIso,
} from './paths'
import {
  getBatchStateMtimeMs,
  getDenyList,
  listActiveSessions,
  listBatches,
  readBatchState,
  readJsonSafe,
  removeSafe,
  writeJsonAtomic,
  type BridgeInfo,
} from './store'
import { ApiError, validateAndCreateBatch } from './validate'

const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`

function isAllowedRequest(req: IncomingMessage, port: number): boolean {
  const host = String(req.headers.host || '')
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return false
  }
  const origin = req.headers.origin
  return origin === undefined || origin === EXTENSION_ORIGIN
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, data: unknown): void {
  const raw = Buffer.from(JSON.stringify(data), 'utf-8')
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json',
    'Content-Length': raw.length,
    'Cache-Control': 'no-store',
  }
  if (req.headers.origin === EXTENSION_ORIGIN) {
    headers['Access-Control-Allow-Origin'] = EXTENSION_ORIGIN
  }
  res.writeHead(status, headers)
  res.end(raw)
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const clHeader = req.headers['content-length']
    if (clHeader !== undefined) {
      const len = parseInt(clHeader, 10)
      if (!Number.isFinite(len) || len <= 0 || len > MAX_BODY) {
        reject(new ApiError(413, 'the batch is empty or larger than 40 MB'))
        return
      }
    }

    const chunks: Buffer[] = []
    let total = 0

    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > MAX_BODY) {
        reject(new ApiError(413, 'the batch is empty or larger than 40 MB'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      if (total === 0) {
        reject(new ApiError(413, 'the batch is empty or larger than 40 MB'))
        return
      }
      resolve(Buffer.concat(chunks))
    })

    req.on('error', (err) => reject(err))
  })
}

export async function buildApiStatus(home: string) {
  const [bs, live, deny] = await Promise.all([
    listBatches(home),
    listActiveSessions(home),
    getDenyList(home),
  ])

  const names = new Set(live.map((s) => s.name))
  const cutoffMs = Date.now() - 3600 * 1000

  for (const b of bs) {
    if (b.state === 'working' && b.session && !names.has(b.session)) {
      const mtime = await getBatchStateMtimeMs(home, b.id)
      if (mtime > cutoffMs) {
        live.push({ name: b.session, cwd: null, since: null, working: b.id })
        names.add(b.session)
      }
    }
  }

  return {
    ok: true,
    protocol: PROTOCOL,
    build: getBuildHash(),
    impl: BRIDGE_IMPL,
    deny,
    listening: live,
    working: bs.filter((b) => b.state === 'working').map((b) => ({ id: b.id, session: b.session })),
    queued: bs.filter((b) => b.state === 'queued').length,
  }
}

export function createBridgeServer(home: string, port: number): Server {
  return createServer((req, res) => {
    const method = req.method || 'GET'
    const rawUrl = req.url || '/'

    if (method === 'OPTIONS') {
      const ok = isAllowedRequest(req, port)
      const headers: Record<string, string> = { 'Content-Length': '0' }
      if (ok && req.headers.origin === EXTENSION_ORIGIN) {
        headers['Access-Control-Allow-Origin'] = EXTENSION_ORIGIN
        headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
        headers['Access-Control-Allow-Headers'] = 'Content-Type'
      }
      res.writeHead(ok ? 204 : 403, headers)
      res.end()
      return
    }

    ;(async () => {
      try {
        if (!isAllowedRequest(req, port)) {
          throw new ApiError(403, 'only the UI Annotate extension may call this')
        }

        const path = rawUrl.split('?')[0].replace(/\/+$/, '') || '/'

        if (method === 'GET' && path === '/status') {
          sendJson(req, res, 200, await buildApiStatus(home))
          return
        }

        const batchMatch = path.match(/^\/batches\/([^/]+)$/)
        if (method === 'GET' && batchMatch) {
          const bid = decodeURIComponent(batchMatch[1])
          const st = await readBatchState(home, bid)
          if (!st) throw new ApiError(404, 'no such batch')
          sendJson(req, res, 200, { ...st, ok: true })
          return
        }

        if (method === 'POST' && path === '/send') {
          const rawBuf = await readRequestBody(req)
          let parsed: unknown
          try {
            parsed = JSON.parse(rawBuf.toString('utf-8'))
          } catch {
            throw new ApiError(400, 'not JSON')
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new ApiError(400, 'the body must be an object')
          }
          const result = await validateAndCreateBatch(home, parsed as Record<string, unknown>)
          sendJson(req, res, 200, { ...result, ok: true })
          return
        }

        throw new ApiError(404, 'no such call')
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          process.stderr.write(`${nowIso()} refused ${method} ${rawUrl} (${err.status}): ${err.message}\n`)
          sendJson(req, res, err.status, { ok: false, error: err.message })
        } else {
          const msg = err instanceof Error ? err.message : String(err)
          process.stderr.write(`${nowIso()} error ${method} ${rawUrl}: ${msg}\n`)
          if (!res.headersSent) {
            sendJson(req, res, 500, { ok: false, error: 'internal bridge error' })
          }
        }
      }
    })()
  })
}

/**
 * Run the HTTP bridge in the foreground until terminated.
 */
export async function serveBridge(home: string, port: number): Promise<void> {
  await mkdir(home, { recursive: true })
  const server = createBridgeServer(home, port)
  const infoPath = join(home, 'bridge.json')

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.off('error', reject)
      resolve()
    })
  })

  await writeJsonAtomic(infoPath, {
    pid: process.pid,
    port,
    protocol: PROTOCOL,
    build: getBuildHash(),
    impl: BRIDGE_IMPL,
    since: nowIso(),
  } satisfies BridgeInfo)

  process.stdout.write(`UI Annotate bridge on http://127.0.0.1:${port}\n`)

  await new Promise<void>((resolve) => {
    let closing = false
    const shutdown = async () => {
      if (closing) return
      closing = true
      server.close()
      const latest = await readJsonSafe<BridgeInfo | null>(infoPath, null)
      if (latest?.pid === process.pid) {
        await removeSafe(infoPath)
      }
      resolve()
    }
    process.once('SIGINT', () => {
      void shutdown()
    })
    process.once('SIGTERM', () => {
      void shutdown()
    })
  })
}
