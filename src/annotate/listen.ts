import { open, mkdir } from 'fs/promises'
import { join } from 'path'
import { SESSION_RE, defaultSessionName, nowIso } from './paths'
import {
  batchDir,
  isSessionFresh,
  listBatches,
  readJsonSafe,
  removeSafe,
  setBatchState,
  writeJsonAtomic,
  type SessionRecord,
} from './store'
import { ensureBridge, isProcessAlive, terminatePid } from './process'
import { installExtension } from './extension'

export interface ListenOptions {
  home: string
  port: number
  session?: string
  timeoutSeconds?: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Register a listening agent session, auto-start the bridge, and block until a queued batch
 * is claimed (returns 0) or `--timeout` expires (returns 3).
 */
export async function runListen(opts: ListenOptions): Promise<number> {
  const { home, port } = opts
  const name = opts.session || process.env.UI_ANNOTATE_SESSION || defaultSessionName()
  if (!SESSION_RE.test(name)) {
    throw new Error(`Bad session name: ${JSON.stringify(name)}`)
  }

  // Ensure extension copy and bridge are up
  await installExtension(home)
  await ensureBridge(home, port)

  const sessionsDir = join(home, 'sessions')
  await mkdir(sessionsDir, { recursive: true })
  const sessPath = join(sessionsDir, `${name}.json`)
  const since = nowIso()

  const isMine = async () => {
    const cur = await readJsonSafe<SessionRecord | null>(sessPath, null)
    return cur?.pid === process.pid
  }

  const cleanup = async () => {
    if (await isMine()) {
      await removeSafe(sessPath)
    }
  }

  // Stop any earlier live listener for this same session name
  const prev = await readJsonSafe<SessionRecord | null>(sessPath, null)
  if (prev?.pid && prev.pid !== process.pid && isSessionFresh(prev) && isProcessAlive(prev.pid)) {
    terminatePid(prev.pid)
  }

  let stopped = false
  const onSignal = () => {
    stopped = true
    void cleanup().finally(() => process.exit(130))
  }
  process.once('SIGTERM', onSignal)
  process.once('SIGINT', onSignal)

  process.stdout.write(`Listening as "${name}".\n`)

  const timeoutMs = opts.timeoutSeconds && opts.timeoutSeconds > 0 ? opts.timeoutSeconds * 1000 : 0
  const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : 0
  let lastHeartbeat = 0

  try {
    while (!stopped) {
      const now = Date.now()
      if (now - lastHeartbeat >= 5000) {
        await writeJsonAtomic(sessPath, {
          name,
          cwd: process.cwd(),
          pid: process.pid,
          since,
          lastSeen: nowIso(),
        } satisfies SessionRecord)
        lastHeartbeat = now
      }

      const all = await listBatches(home)
      for (const st of all) {
        if (st.state !== 'queued') continue
        const claimPath = join(batchDir(home, st.id), 'claimed')
        try {
          const fh = await open(claimPath, 'wx')
          await fh.close()
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException | null)?.code
          if (code === 'EEXIST') continue
          throw err
        }

        await setBatchState(home, st.id, { state: 'working', session: name })
        const mdPath = join(batchDir(home, st.id), 'batch.md')
        process.stdout.write(`UI Annotate batch ${st.id}: ${st.count} change(s) on ${st.url ?? ''}\n`)
        process.stdout.write(
          `Read ${mdPath}. When everything is done, run: dotai annotate done ${st.id} - (your summary on stdin)\n`
        )
        return 0
      }

      if (deadline > 0 && Date.now() >= deadline) {
        process.stdout.write('No batch yet: run `dotai annotate listen` again to keep listening.\n')
        return 3
      }

      await sleep(250)
    }
    return 130
  } finally {
    process.off('SIGTERM', onSignal)
    process.off('SIGINT', onSignal)
    await cleanup()
  }
}
