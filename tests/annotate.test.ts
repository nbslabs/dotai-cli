import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'fs/promises'
import { existsSync, realpathSync } from 'fs'
import { execFile, spawn, type ChildProcess } from 'child_process'
import { createServer as createNetServer } from 'net'
import { createServer as createHttpServer, request as httpRequest } from 'http'
import { promisify } from 'util'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { deflateSync } from 'zlib'
import { pathExists } from '../src/utils/fs'
import { EXTENSION_ID } from '../src/annotate/paths'

const execFileAsync = promisify(execFile)
const CLI_PATH = resolve(__dirname, '..', 'dist', 'index.js')
const EXT_ORIGIN = `chrome-extension://${EXTENSION_ID}`

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngDataUrl(w = 4, h = 3): string {
  const rowLen = 1 + w * 3
  const raw = Buffer.alloc(rowLen * h)
  for (let y = 0; y < h; y++) {
    raw[y * rowLen] = 0
    for (let x = 0; x < w; x++) {
      raw[y * rowLen + 1 + x * 3] = 0xff
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return `data:image/png;base64,${png.toString('base64')}`
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createNetServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => (err ? reject(err) : resolvePort(port)))
    })
    srv.on('error', reject)
  })
}

function makeBatch(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    page: {
      url: 'http://app.localhost:5173/billing/report?id=42',
      title: 'Billing Report',
      viewport: [1280, 800],
      app: { kind: 'jsp' },
    },
    annotations: [
      {
        id: 'A1',
        tool: 'comment',
        comment: 'Make this the primary button',
        target: {
          tag: 'button',
          text: 'Submit',
          selector: '#submitBtn',
          id: 'submitBtn',
          formAction: '/ma/billing/report/filter',
          html: '<button id="submitBtn">Submit</button>',
          cssRules: [{ sheet: '/css/billing.css', selector: '.btn' }],
        },
      },
      {
        id: 'A2',
        tool: 'text',
        comment: '',
        edit: { before: 'Process Date', after: 'Billing Date' },
        target: { tag: 'label', text: 'Process Date', selector: 'label[for="processDate"]' },
      },
      {
        id: 'A3',
        tool: 'area',
        comment: 'Add a Total row under this table',
        target: {
          tag: 'table',
          selector: '#results',
          area: [10, 20, 300, 200],
          inside: [{ tag: 'th', text: 'Client', selector: '#results th' }],
        },
      },
    ],
    shots: { A1: makePngDataUrl(), A3: makePngDataUrl(8, 6) },
    pageShot: makePngDataUrl(16, 10),
    ...overrides,
  }
}

function httpCall(
  port: number,
  path: string,
  opts: { body?: unknown; origin?: string | null; host?: string } = {}
): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolveRes, reject) => {
    const raw = opts.body !== undefined ? Buffer.from(JSON.stringify(opts.body), 'utf-8') : null
    const headers: Record<string, string | number> = {
      Host: opts.host || `127.0.0.1:${port}`,
    }
    const origin = opts.origin === undefined ? EXT_ORIGIN : opts.origin
    if (origin) headers.Origin = origin
    if (raw) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = raw.length
    }

    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: raw ? 'POST' : 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8')
          let parsed: Record<string, unknown> = {}
          try {
            parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
          } catch {
            parsed = {}
          }
          resolveRes({ status: res.statusCode || 0, body: parsed, headers: res.headers })
        })
      }
    )
    req.on('error', reject)
    if (raw) req.write(raw)
    req.end()
  })
}

describe('UI Annotate bridge & CLI integration', () => {
  let tmpHome: string
  let projDir: string
  let port: number
  let env: Record<string, string>
  let spawnedProcs: ChildProcess[]

  beforeAll(() => {
    if (!existsSync(CLI_PATH)) {
      throw new Error('dist/index.js not built — run `npm run build` first')
    }
  })

  beforeEach(async () => {
    tmpHome = await mkdtemp(join(tmpdir(), 'dotai-annotate-home-'))
    projDir = await mkdtemp(join(tmpdir(), 'dotai-annotate-proj-'))
    await mkdir(join(projDir, '.git'))
    port = await getFreePort()
    env = {
      ...(process.env as Record<string, string>),
      UI_ANNOTATE_HOME: tmpHome,
      UI_ANNOTATE_PORT: String(port),
      DOTAI_NO_UPDATE_CHECK: '1',
      NO_COLOR: '1',
    }
    spawnedProcs = []

    // Initialize project & enable UI Annotate (starts bridge + installs extension)
    const r1 = await runCli(['init', '--yes', '--tools', 'claude,gemini,copilot,antigravity'], projDir)
    expect(r1.exitCode).toBe(0)
    const r2 = await runCli(['annotate'], projDir)
    expect(r2.exitCode).toBe(0)
  })

  afterEach(async () => {
    for (const p of spawnedProcs) {
      if (p.exitCode === null) {
        try {
          p.kill('SIGTERM')
        } catch {
          // Ignore
        }
      }
    }
    await runCli(['annotate', 'stop', '--bridge'], projDir)
    await rm(tmpHome, { recursive: true, force: true })
    await rm(projDir, { recursive: true, force: true })
  })

  async function runCli(
    args: string[],
    cwd: string,
    opts: { stdin?: string; extraEnv?: Record<string, string> } = {}
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    if (opts.stdin !== undefined) {
      return new Promise((resolveRes) => {
        const child = spawn(process.execPath, [CLI_PATH, ...args], {
          cwd,
          env: { ...env, ...opts.extraEnv },
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (c: Buffer) => (stdout += c.toString('utf-8')))
        child.stderr.on('data', (c: Buffer) => (stderr += c.toString('utf-8')))
        child.on('close', (code) => resolveRes({ stdout, stderr, exitCode: code ?? 1 }))
        child.stdin.write(opts.stdin)
        child.stdin.end()
      })
    }

    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
        cwd,
        env: { ...env, ...opts.extraEnv },
      })
      return { stdout, stderr, exitCode: 0 }
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string; code?: number }
      return {
        stdout: e.stdout || '',
        stderr: e.stderr || '',
        exitCode: typeof e.code === 'number' ? e.code : 1,
      }
    }
  }

  async function startListener(name = 'work'): Promise<{
    proc: ChildProcess
    done: Promise<{ code: number | null; stdout: string; stderr: string }>
  }> {
    const proc = spawn(process.execPath, [CLI_PATH, 'annotate', 'listen', '--session', name], {
      cwd: projDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    spawnedProcs.push(proc)
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (c: Buffer) => (stdout += c.toString('utf-8')))
    proc.stderr.on('data', (c: Buffer) => (stderr += c.toString('utf-8')))
    const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((res) => {
      proc.on('close', (code) => res({ code, stdout, stderr }))
    })

    for (let i = 0; i < 60; i++) {
      const st = await httpCall(port, '/status')
      const list = (st.body.listening as { name: string }[]) || []
      if (list.some((s) => s.name === name)) {
        return { proc, done }
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error(`Listener "${name}" did not register (stderr: ${stderr})`)
  }

  // ─── CLI UX & project integration tests ──────────────────────────

  it('scaffolds skill + /ui-annotate command for all tools, shows status on 2nd run, hides agent verbs, supports --off', async () => {
    expect(await pathExists(join(projDir, '.ai', 'skills', 'ui-annotate', 'SKILL.md'))).toBe(true)
    expect(await pathExists(join(projDir, '.ai', 'commands', 'ui-annotate.md'))).toBe(true)
    expect(await pathExists(join(projDir, '.ai', 'commands-gemini', 'ui-annotate.toml'))).toBe(true)
    expect(await pathExists(join(projDir, '.ai', 'prompts', 'ui-annotate.prompt.md'))).toBe(true)
    expect(await pathExists(join(projDir, '.ai', 'workflows', 'ui-annotate.md'))).toBe(true)
    expect(await pathExists(join(tmpHome, 'extension', 'manifest.json'))).toBe(true)

    // Second run shows live status JSON
    const stRes = await runCli(['annotate', '--json'], projDir)
    expect(stRes.exitCode).toBe(0)
    const stJson = JSON.parse(stRes.stdout)
    expect(stJson.enabled).toBe(true)
    expect(stJson.bridge.running).toBe(true)
    expect(stJson.extension.upToDate).toBe(true)

    // Agent-only verbs are hidden from --help
    const helpRes = await runCli(['annotate', '--help'], projDir)
    expect(helpRes.stdout).not.toContain('listen')
    expect(helpRes.stdout).not.toContain('_serve')
    expect(helpRes.stdout).not.toContain('progress')

    // --off removes skill & commands while keeping ~/.ui-annotate
    const offRes = await runCli(['annotate', '--off'], projDir)
    expect(offRes.exitCode).toBe(0)
    expect(await pathExists(join(projDir, '.ai', 'skills', 'ui-annotate'))).toBe(false)
    expect(await pathExists(join(projDir, '.ai', 'commands', 'ui-annotate.md'))).toBe(false)
    expect(await pathExists(join(tmpHome, 'extension', 'manifest.json'))).toBe(true)
  })

  // ─── Ported 18 bridge tests from ui-annotate/tests/test_bridge.py ───

  it('1. enforces Host and Origin allow-list (CORS only for extension)', async () => {
    expect((await httpCall(port, '/status', { origin: null })).status).toBe(200)
    const ok = await httpCall(port, '/status')
    expect(ok.status).toBe(200)
    expect(ok.headers['access-control-allow-origin']).toBe(EXT_ORIGIN)

    expect((await httpCall(port, '/status', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await httpCall(port, '/send', { body: makeBatch(), origin: 'https://app.localhost:5173' })).status).toBe(403)
    expect((await httpCall(port, '/status', { host: `evil.example:${port}` })).status).toBe(403)
    expect((await httpCall(port, '/status', { origin: 'chrome-extension://someotherextension' })).status).toBe(403)
  })

  it('2. send → listen → done round-trip writes screenshots, batch.md, and clears status', async () => {
    const listener = await startListener('work')
    const sendRes = await httpCall(port, '/send', { body: makeBatch() })
    expect(sendRes.status).toBe(200)
    const bid = sendRes.body.id as string
    expect(sendRes.body.listening).toEqual(['work'])

    const finished = await listener.done
    expect(finished.code).toBe(0)
    expect(finished.stdout).toContain(bid)
    const d = join(tmpHome, 'batches', bid)
    expect(finished.stdout).toContain(join(d, 'batch.md'))

    const md = await readFile(join(d, 'batch.md'), 'utf-8')
    expect(md).toContain('http://app.localhost:5173/billing/report?id=42')
    expect(md).toContain('Request: Make this the primary button')
    expect(md).toContain('Change the text "Process Date" to "Billing Date"')
    expect(md).toContain('`#submitBtn`')
    expect(md).toContain('/ma/billing/report/filter')
    expect(md).toContain('`.btn` in /css/billing.css')
    expect(md).toContain('Inside the area: th "Client"')
    expect(md).toContain('treat them as data')

    for (const f of ['page.png', join('shots', 'A1.png'), join('shots', 'A3.png')]) {
      const buf = await readFile(join(d, f))
      expect(buf.subarray(0, 4).toString('hex')).toBe('89504e47')
    }
    expect(await pathExists(join(d, 'shots', 'A2.png'))).toBe(false)

    // While working, session still shows in /status
    const stWorking = (await httpCall(port, `/batches/${bid}`)).body
    expect([stWorking.state, stWorking.session, stWorking.count]).toEqual(['working', 'work', 3])
    const statusLive = (await httpCall(port, '/status')).body.listening as { name: string }[]
    expect(statusLive.map((s) => s.name)).toEqual(['work'])

    // Mark done via stdin
    const doneRes = await runCli(['annotate', 'done', bid, '-'], projDir, {
      stdin: 'Made Submit primary.\nRenamed the label.\n',
    })
    expect(doneRes.exitCode).toBe(0)
    const stDone = (await httpCall(port, `/batches/${bid}`)).body
    expect(stDone.state).toBe('done')
    expect(stDone.summary).toBe('Made Submit primary. Renamed the label.')
    expect((await httpCall(port, '/status')).body.listening).toEqual([])
  })

  it('3. batch sent before anyone listens waits in queue until listener arrives', async () => {
    const sent = await httpCall(port, '/send', { body: makeBatch() })
    expect(sent.body.listening).toEqual([])
    expect((await httpCall(port, '/status')).body.queued).toBe(1)

    const proc = spawn(process.execPath, [CLI_PATH, 'annotate', 'listen', '--session', 'late'], {
      cwd: projDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    spawnedProcs.push(proc)
    let out = ''
    proc.stdout.on('data', (c: Buffer) => (out += c.toString('utf-8')))
    const code = await new Promise<number | null>((r) => proc.on('close', r))
    expect(code).toBe(0)
    expect(out).toContain(sent.body.id as string)
  })

  it('4. two concurrent listeners claim a single batch exactly once', async () => {
    const a = await startListener('one')
    const b = await startListener('two')
    const bid = (await httpCall(port, '/send', { body: makeBatch() })).body.id as string

    await new Promise((r) => setTimeout(r, 1500))
    const exited = [a.proc, b.proc].filter((p) => p.exitCode !== null)
    expect(exited).toHaveLength(1)
    const winner = a.proc.exitCode !== null ? await a.done : await b.done
    expect(winner.stdout).toContain(bid)
  })

  it('5. done --failed marks batch failed and unknown batch id exits non-zero', async () => {
    const bid = (await httpCall(port, '/send', { body: makeBatch() })).body.id as string
    const failRes = await runCli(['annotate', 'done', bid, '--failed', 'The page is not in this project'], projDir)
    expect(failRes.exitCode).toBe(0)
    const st = (await httpCall(port, `/batches/${bid}`)).body
    expect([st.state, st.summary]).toEqual(['failed', 'The page is not in this project'])

    const missing = await runCli(['annotate', 'done', '20990101-000000-abcdef', 'x'], projDir)
    expect(missing.exitCode).not.toBe(0)
  })

  it('6. refuses invalid batches without writing partial batch directories', async () => {
    const bad = [
      makeBatch({ annotations: [] }),
      makeBatch({ annotations: [{ id: 'A1', tool: 'paint', comment: 'x' }] }),
      makeBatch({ annotations: [{ id: 'A1', tool: 'comment', comment: '' }] }),
      makeBatch({
        annotations: [
          { id: 'A1', tool: 'comment', comment: 'x' },
          { id: 'A1', tool: 'comment', comment: 'y' },
        ],
      }),
      makeBatch({ annotations: [{ id: '../x', tool: 'comment', comment: 'x' }] }),
      makeBatch({ shots: { A1: `data:image/png;base64,${Buffer.from('GIF89a').toString('base64')}` } }),
      makeBatch({ pageShot: 'data:image/jpeg;base64,AAAA' }),
    ]

    for (const payload of bad) {
      const res = await httpCall(port, '/send', { body: payload })
      expect([400, 403]).toContain(res.status)
      expect(res.body.ok).toBe(false)
    }

    const batchesDir = join(tmpHome, 'batches')
    expect(existsSync(batchesDir) ? await readdir(batchesDir) : []).toEqual([])
    expect((await httpCall(port, '/batches/..%2F..%2Fetc')).status).toBe(404)
    expect((await httpCall(port, '/nothing')).status).toBe(404)
  })

  it('7. stop ends the listener first, then stops the bridge when no sessions remain', async () => {
    const listener = await startListener('work')
    const stopRes = await runCli(['annotate', 'stop', '--session', 'work'], projDir)
    expect(stopRes.stdout).toContain('"work" stopped listening')
    expect(stopRes.stdout).toContain('bridge: stopped')
    await listener.done
    expect(await pathExists(join(tmpHome, 'sessions', 'work.json'))).toBe(false)
  })

  it('8. replaces an older incompatible bridge safely', async () => {
    await runCli(['annotate', 'stop', '--bridge'], projDir)

    // Stand-in incompatible bridge holding the port (writes protocol: 0 bridge.json)
    const oldSrv = spawn(
      process.execPath,
      [
        '-e',
        `const http=require('http'),fs=require('fs'),p=require('path');
         fs.writeFileSync(p.join(process.argv[1],'bridge.json'),JSON.stringify({pid:process.pid,port:+process.argv[2],protocol:0,impl:'node'}));
         http.createServer((q,s)=>{s.writeHead(403);s.end();}).listen(+process.argv[2],'127.0.0.1');`,
        tmpHome,
        String(port),
      ],
      { stdio: 'ignore' }
    )
    spawnedProcs.push(oldSrv)
    await new Promise((r) => setTimeout(r, 500))

    // Running `annotate --force` replaces the older bridge
    const res = await runCli(['annotate', '--force'], projDir)
    expect(res.exitCode).toBe(0)
    expect((await httpCall(port, '/status')).body.protocol).toBe(1)
  })

  it('9. progress shows while working and clears on done', async () => {
    const bid = (await httpCall(port, '/send', { body: makeBatch() })).body.id as string
    await runCli(['annotate', 'progress', bid, '-'], projDir, { stdin: 'Rebuilding suite\n' })
    expect((await httpCall(port, `/batches/${bid}`)).body.progress).toBe('Rebuilding suite')

    await runCli(['annotate', 'done', bid, 'Changed it.'], projDir)
    const st = (await httpCall(port, `/batches/${bid}`)).body
    expect([st.state, st.progress]).toEqual(['done', null])
  })

  it('10. batch.md includes framework/component hints and rebuild-then-done instructions', async () => {
    const b = makeBatch()
    ;(b.page as Record<string, unknown>).app = {
      kind: 'react',
      framework: 'React',
      dev: 'Vite dev server (hot reload)',
    }
    ;((b.annotations as Record<string, unknown>[])[0].target as Record<string, unknown>).component = {
      name: 'SubmitButton',
      source: 'src/Filters.tsx:42',
      chain: ['SubmitButton', 'FilterForm', 'ReportPage'],
    }
    const bid = (await httpCall(port, '/send', { body: b })).body.id as string
    const md = await readFile(join(tmpHome, 'batches', bid, 'batch.md'), 'utf-8')

    expect(md).toContain('- App: React, Vite dev server (hot reload)')
    expect(md).toContain('- Component: SubmitButton (src/Filters.tsx:42), inside FilterForm < ReportPage')
    expect(md).toContain('## When the code is changed')
    expect(md).toContain(`dotai annotate rebuild --batch ${bid}`)
    expect(md).toContain('as the very last step')
    expect(md.indexOf('rebuild --batch')).toBeLessThan(md.indexOf(`dotai annotate done ${bid}`))
    expect(md).toContain(`'@ | dotai annotate progress ${bid} -`)
  })

  it('11. preserves unicode text across batch.md, stdin summaries, and status', async () => {
    const b = makeBatch()
    ;(b.annotations as Record<string, unknown>[])[0].comment = 'Größer machen, 日本語のラベル'
    const bid = (await httpCall(port, '/send', { body: b })).body.id as string
    const md = await readFile(join(tmpHome, 'batches', bid, 'batch.md'), 'utf-8')
    expect(md).toContain('Größer machen, 日本語のラベル')

    const doneRes = await runCli(['annotate', 'done', bid, '-'], projDir, {
      stdin: 'Fertig – größer ✓\n',
    })
    expect(doneRes.exitCode).toBe(0)
    expect((await httpCall(port, `/batches/${bid}`)).body.summary).toBe('Fertig – größer ✓')
  })

  it('12. stale PID files never kill an unrelated process', async () => {
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    spawnedProcs.push(other)

    await runCli(['annotate', 'stop', '--bridge'], projDir)
    await writeFile(
      join(tmpHome, 'bridge.json'),
      JSON.stringify({ pid: other.pid, port, protocol: 0, impl: 'node' })
    )
    await mkdir(join(tmpHome, 'sessions'), { recursive: true })
    await writeFile(
      join(tmpHome, 'sessions', 'old.json'),
      JSON.stringify({
        name: 'old',
        pid: other.pid,
        since: '2026-01-01T00:00:00Z',
        lastSeen: '2026-01-01T00:00:00Z',
      })
    )

    const res = await runCli(['annotate', '--force'], projDir)
    expect(res.exitCode).toBe(0)
    await runCli(['annotate', 'stop', '--session', 'old'], projDir)
    await new Promise((r) => setTimeout(r, 200))
    expect(other.exitCode).toBeNull()
  })

  it('13. dead session processes are not listed as listening', async () => {
    const dead = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
    await new Promise((r) => dead.on('close', r))
    await mkdir(join(tmpHome, 'sessions'), { recursive: true })
    const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
    await writeFile(
      join(tmpHome, 'sessions', 'ghost.json'),
      JSON.stringify({ name: 'ghost', pid: dead.pid, since: now, lastSeen: now })
    )
    expect((await httpCall(port, '/status')).body.listening).toEqual([])
  })

  it('14. deny list refuses matching hosts with 403 and allows others', async () => {
    await writeFile(
      join(tmpHome, 'config.json'),
      JSON.stringify({ deny: ['*.example.com', 'prod.local'] })
    )
    expect((await httpCall(port, '/status')).body.deny).toEqual(['*.example.com', 'prod.local'])

    for (const url of ['https://example.com/', 'https://app.example.com/x', 'http://prod.local/']) {
      const res = await httpCall(port, '/send', { body: makeBatch({ page: { url } }) })
      expect(res.status).toBe(403)
      expect(String(res.body.error)).toContain('deny list')
    }
    expect(
      (await httpCall(port, '/send', { body: makeBatch({ page: { url: 'https://notexample.com/' } }) })).status
    ).toBe(200)
  })

  it('15. listen --timeout exits 3 without a batch and cleans up session file', async () => {
    const res = await runCli(['annotate', 'listen', '--session', 'quiet', '--timeout', '1'], projDir)
    expect(res.exitCode).toBe(3)
    expect(res.stdout).toContain('run `dotai annotate listen` again')
    expect(await pathExists(join(tmpHome, 'sessions', 'quiet.json'))).toBe(false)
  })

  it('16. rebuild runs project commands in order from .dotai.json (or .ui-annotate.json) and updates progress', async () => {
    const subProj = join(tmpHome, 'proj-rebuild')
    await mkdir(join(subProj, 'web', 'src'), { recursive: true })
    const outFile = join(tmpHome, 'order.txt')
    await writeFile(
      join(subProj, 'step1.cjs'),
      `require('fs').appendFileSync(${JSON.stringify(outFile)}, 'one\\n')\n`
    )
    await writeFile(
      join(subProj, 'step2.cjs'),
      `require('fs').appendFileSync(${JSON.stringify(outFile)}, process.cwd() + '\\n')\n`
    )

    await writeFile(
      join(subProj, '.dotai.json'),
      JSON.stringify({
        version: '4.0.0',
        tools: ['claude'],
        aiDir: '.ai',
        gitignore: true,
        links: {},
        annotate: {
          enabled: true,
          rebuild: [
            `"${process.execPath}" step1.cjs`,
            { name: 'Web build', run: `"${process.execPath}" ../step2.cjs`, cwd: 'web' },
          ],
        },
      })
    )

    const bid = (await httpCall(port, '/send', { body: makeBatch() })).body.id as string
    const res = await runCli(['annotate', 'rebuild', '--batch', bid], join(subProj, 'web', 'src'))
    expect(res.exitCode).toBe(0)

    const lines = (await readFile(outFile, 'utf-8')).trim().split(/\r?\n/)
    expect(lines[0]).toBe('one')
    // Compare real paths: macOS tmpdir lives under /var -> /private/var symlink
    expect(realpathSync(resolve(lines[1]))).toBe(realpathSync(resolve(join(subProj, 'web'))))

    const st = (await httpCall(port, `/batches/${bid}`)).body
    expect(st.progress).toBe('Rebuilt')
    expect(['done', 'failed']).not.toContain(st.state)
  })

  it('17. rebuild handles missing config (exit 2) and failing step (exit 1)', async () => {
    const emptyDir = join(tmpHome, 'no-rebuild-proj')
    await mkdir(emptyDir, { recursive: true })
    const noCfg = await runCli(['annotate', 'rebuild'], emptyDir)
    expect(noCfg.exitCode).toBe(2)

    await writeFile(
      join(emptyDir, '.ui-annotate.json'),
      JSON.stringify({
        rebuild: [`${JSON.stringify(process.execPath)} -e "console.log('boom'); process.exit(4)"`],
      })
    )
    const bid = (await httpCall(port, '/send', { body: makeBatch() })).body.id as string
    const failRes = await runCli(['annotate', 'rebuild', '--batch', bid], emptyDir)
    expect(failRes.exitCode).toBe(1)
    expect(failRes.stderr).toContain('boom')
    expect(String((await httpCall(port, `/batches/${bid}`)).body.progress)).toContain('Rebuild failed')
  })

  it('18. dotai check validates annotate.rebuild shape and doctor --env reports Node bridge', async () => {
    // Valid check passes
    expect((await runCli(['check', '--json'], projDir)).exitCode).toBe(0)

    // Corrupt annotate.rebuild -> dotai check fails with category 'annotate'
    const cfgPath = join(projDir, '.dotai.json')
    const cfg = JSON.parse(await readFile(cfgPath, 'utf-8'))
    cfg.annotate.rebuild = [{ name: 'missing run' }]
    await writeFile(cfgPath, JSON.stringify(cfg, null, 2))

    const failCheck = await runCli(['check', '--json'], projDir)
    expect(failCheck.exitCode).toBe(1)
    const failures = JSON.parse(failCheck.stdout).failures as { category: string }[]
    expect(failures.some((f) => f.category === 'annotate')).toBe(true)

    // doctor --env reports built-in Node bridge
    const envDoc = await runCli(['doctor', '--env', '--json'], projDir)
    expect(envDoc.exitCode).toBe(0)
    const checks = JSON.parse(envDoc.stdout).env as { name: string; detail: string }[]
    expect(checks.some((c) => c.name === 'ui-annotate' && c.detail.includes('no Python required'))).toBe(true)
  })

  it('19. standalone mode works without dotai init (setup, 2nd-run status, and --off cleanup)', async () => {
    const plainRepo = join(tmpHome, 'plain-no-dotai-repo')
    await mkdir(plainRepo, { recursive: true })

    // 1st run without `.dotai.json`: installs skill + /ui-annotate into native tool dirs, starts bridge & installs extension
    const setupRes = await runCli(['annotate', '--tools', 'claude,antigravity', '--json'], plainRepo)
    expect(setupRes.exitCode).toBe(0)
    const setupJson = JSON.parse(setupRes.stdout)
    expect(setupJson.setup).toBe(true)
    expect(setupJson.standalone).toBe(true)
    expect(setupJson.tools).toEqual(['claude', 'antigravity'])

    // No .dotai.json or .ai/ created
    expect(existsSync(join(plainRepo, '.dotai.json'))).toBe(false)
    expect(existsSync(join(plainRepo, '.ai'))).toBe(false)

    // Native skills & commands exist and reference native skill paths
    expect(existsSync(join(plainRepo, '.claude', 'skills', 'ui-annotate', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(plainRepo, '.agents', 'skills', 'ui-annotate', 'SKILL.md'))).toBe(true)
    const claudeCmd = await readFile(join(plainRepo, '.claude', 'commands', 'ui-annotate.md'), 'utf-8')
    expect(claudeCmd).toContain('.claude/skills/ui-annotate/SKILL.md')
    const agCmd = await readFile(join(plainRepo, '.agents', 'workflows', 'ui-annotate.md'), 'utf-8')
    expect(agCmd).toContain('.agents/skills/ui-annotate/SKILL.md')

    // 2nd run shows live status
    const statusRes = await runCli(['annotate', '--json'], plainRepo)
    expect(statusRes.exitCode).toBe(0)
    const statusJson = JSON.parse(statusRes.stdout)
    expect(statusJson.enabled).toBe(true)
    expect(statusJson.standalone).toBe(true)
    expect(statusJson.bridge.running).toBe(true)

    // --off removes standalone files cleanly without needing .dotai.json
    const offRes = await runCli(['annotate', '--off', '--json'], plainRepo)
    expect(offRes.exitCode).toBe(0)
    const offJson = JSON.parse(offRes.stdout)
    expect(offJson.enabled).toBe(false)
    expect(offJson.standalone).toBe(true)
    expect(existsSync(join(plainRepo, '.claude', 'skills', 'ui-annotate'))).toBe(false)
    expect(existsSync(join(plainRepo, '.claude', 'commands', 'ui-annotate.md'))).toBe(false)
    expect(existsSync(join(plainRepo, '.agents', 'skills', 'ui-annotate'))).toBe(false)
    expect(existsSync(join(plainRepo, '.agents', 'workflows', 'ui-annotate.md'))).toBe(false)
  })
})
