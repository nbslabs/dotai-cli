import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { MAX_SHOT, PNG_MAGIC, VALID_TOOLS, formatBatchTimestamp, nowIso } from './paths'
import {
  batchDir,
  getDenyList,
  matchDeniedHost,
  listActiveSessions,
  setBatchState,
  writeJsonAtomic,
} from './store'
import { renderBatchMarkdown, type AnnotationItem, type BatchPayload } from './render'

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function need(cond: unknown, msg: string, status = 400): asserts cond {
  if (!cond) throw new ApiError(status, msg)
}

function validateText(v: unknown, limit: number, field: string): string {
  need(v === undefined || v === null || typeof v === 'string', `${field} must be text`)
  const trimmed = (v || '').trim()
  need(trimmed.length <= limit, `${field} is longer than ${limit} characters`)
  return trimmed
}

function decodePngDataUrl(url: unknown, what: string): Buffer {
  need(
    typeof url === 'string' && url.startsWith('data:image/png;base64,'),
    `${what}: a PNG data URL expected`
  )
  const b64 = url.slice('data:image/png;base64,'.length)
  // Strict base64 validation
  need(/^[A-Za-z0-9+/]*={0,2}$/.test(b64) && b64.length % 4 === 0, `${what} is not valid base64`)
  const raw = Buffer.from(b64, 'base64')
  need(
    raw.length >= PNG_MAGIC.length && raw.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC),
    `${what} is not a PNG`
  )
  need(raw.length <= MAX_SHOT, `${what} is larger than 8 MB`)
  return raw
}

export interface SendBatchResult {
  id: string
  state: 'queued'
  listening: string[]
}

export async function validateAndCreateBatch(
  home: string,
  body: Record<string, unknown>
): Promise<SendBatchResult> {
  const pageRaw = body.page ?? {}
  need(pageRaw && typeof pageRaw === 'object' && !Array.isArray(pageRaw), 'page must be an object')
  const page = pageRaw as Record<string, unknown>

  // Check deny list against URL hostname
  let hostname = ''
  try {
    if (page.url) hostname = new URL(String(page.url)).hostname
  } catch {
    hostname = ''
  }
  const deny = await getDenyList(home)
  const hit = matchDeniedHost(hostname, deny)
  need(!hit, `this site is on your deny list (${hit})`, 403)

  const annsRaw = body.annotations
  need(
    Array.isArray(annsRaw) && annsRaw.length >= 1 && annsRaw.length <= 100,
    'send 1 to 100 annotations'
  )

  const shotsRaw = body.shots ?? {}
  need(
    shotsRaw && typeof shotsRaw === 'object' && !Array.isArray(shotsRaw),
    'shots must be an object'
  )
  const shotsMap = shotsRaw as Record<string, unknown>

  const seen = new Set<string>()
  const clean: AnnotationItem[] = []

  for (const item of annsRaw) {
    need(item && typeof item === 'object' && !Array.isArray(item), 'each annotation is an object')
    const a = item as Record<string, unknown>
    const aid = a.id
    need(
      typeof aid === 'string' && /^A[0-9]{1,3}$/.test(aid) && !seen.has(aid),
      `bad or repeated id ${JSON.stringify(aid)}`
    )
    seen.add(aid)

    const tool = a.tool
    need(
      typeof tool === 'string' && VALID_TOOLS.has(tool),
      `${aid}: tool must be one of comment, area, text`
    )

    const target = a.target ?? {}
    need(target && typeof target === 'object' && !Array.isArray(target), `${aid}: target must be an object`)

    const edit = a.edit
    need(
      edit === undefined || edit === null || (typeof edit === 'object' && !Array.isArray(edit)),
      `${aid}: edit must be an object`
    )

    const comment = validateText(a.comment, 4000, `${aid} comment`)
    need(comment || edit, `${aid} has no comment`)

    const cleaned: AnnotationItem = {
      id: aid,
      tool: tool as 'comment' | 'area' | 'text',
      comment,
      target: target as AnnotationItem['target'],
      ...(edit ? { edit: edit as { before?: string; after?: string } } : {}),
    }
    clean.push(cleaned)
  }

  // Validate and decode all PNG screenshots BEFORE touching disk
  const decodedShots = new Map<string, Buffer>()
  for (const [aid, url] of Object.entries(shotsMap)) {
    if (seen.has(aid)) {
      decodedShots.set(aid, decodePngDataUrl(url, `screenshot ${aid}`))
    }
  }
  const pagePng = body.pageShot ? decodePngDataUrl(body.pageShot, 'the page screenshot') : null

  const bid = `${formatBatchTimestamp()}-${randomBytes(3).toString('hex')}`
  const dir = batchDir(home, bid)
  await mkdir(join(dir, 'shots'), { recursive: true })

  for (const ann of clean) {
    const rawPng = decodedShots.get(ann.id)
    if (rawPng) {
      const shotPath = join(dir, 'shots', `${ann.id}.png`)
      await writeFile(shotPath, rawPng)
      ann.shot = shotPath
    }
  }

  let pageShotPath: string | null = null
  if (pagePng) {
    pageShotPath = join(dir, 'page.png')
    await writeFile(pageShotPath, pagePng)
  }

  const created = nowIso()
  const batch: BatchPayload = {
    id: bid,
    created,
    page: {
      url: page.url as string | undefined,
      title: page.title as string | undefined,
      viewport: page.viewport as number[] | undefined,
      app: page.app as { kind?: string; framework?: string; dev?: string } | undefined,
    },
    pageShot: pageShotPath,
    annotations: clean,
  }

  await writeJsonAtomic(join(dir, 'batch.json'), batch)
  await writeFile(join(dir, 'batch.md'), renderBatchMarkdown(batch), 'utf-8')
  await setBatchState(home, bid, {
    id: bid,
    created,
    state: 'queued',
    count: clean.length,
    url: batch.page.url ?? null,
    summary: null,
    session: null,
  })

  const active = await listActiveSessions(home)
  return {
    id: bid,
    state: 'queued',
    listening: active.map((s) => s.name),
  }
}
