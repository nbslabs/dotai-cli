import { existsSync, openSync, closeSync } from 'fs'
import { mkdir, readFile } from 'fs/promises'
import { spawn } from 'child_process'
import { dirname, join, resolve } from 'path'
import { formatBatchTimestamp } from './paths'
import { readBatchState, readJsonSafe, setBatchState } from './store'

export type RebuildStep = string | { name?: string; run: string; cwd?: string }

export interface FoundRebuildConfig {
  baseDir: string
  sourcePath: string
  steps: RebuildStep[]
}

/**
 * Walk up from `startDir` looking for `.dotai.json` (`annotate.rebuild`)
 * or fallback `.ui-annotate.json` (`rebuild`).
 */
export async function findRebuildConfig(startDir: string): Promise<FoundRebuildConfig | null> {
  let dir = resolve(startDir)

  while (true) {
    const dotaiPath = join(dir, '.dotai.json')
    if (existsSync(dotaiPath)) {
      const cfg = await readJsonSafe<{ annotate?: { rebuild?: RebuildStep[] } } | null>(dotaiPath, null)
      const steps = cfg?.annotate?.rebuild
      if (Array.isArray(steps) && steps.length > 0) {
        return { baseDir: dir, sourcePath: dotaiPath, steps }
      }
    }

    const legacyPath = join(dir, '.ui-annotate.json')
    if (existsSync(legacyPath)) {
      const cfg = await readJsonSafe<{ rebuild?: RebuildStep[] } | null>(legacyPath, null)
      const steps = cfg?.rebuild
      if (Array.isArray(steps) && steps.length > 0) {
        return { baseDir: dir, sourcePath: legacyPath, steps }
      }
    }

    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

export interface RebuildOptions {
  home: string
  batchId?: string
  projectDir?: string
}

/**
 * Run project rebuild commands in order, logging output to `~/.ui-annotate/logs`
 * and posting progress to the active batch. Never marks the batch done/failed.
 * Exit codes: 0 = ok, 1 = step failed, 2 = no config / invalid config.
 */
export async function runRebuild(opts: RebuildOptions): Promise<number> {
  const startDir = opts.projectDir || process.cwd()
  const found = await findRebuildConfig(startDir)

  if (!found) {
    process.stderr.write(
      'dotai annotate: no rebuild commands in .dotai.json (annotate.rebuild) or .ui-annotate.json\n'
    )
    return 2
  }

  const bid = opts.batchId
  const hasBatch = bid ? Boolean(await readBatchState(opts.home, bid)) : false
  const logsDir = join(opts.home, 'logs')
  await mkdir(logsDir, { recursive: true })

  for (let i = 0; i < found.steps.length; i++) {
    const rawStep = found.steps[i]
    const step = typeof rawStep === 'string' ? { run: rawStep } : rawStep
    if (!step || typeof step !== 'object' || typeof step.run !== 'string' || !step.run.trim()) {
      process.stderr.write(`dotai annotate: rebuild step ${i + 1} is not a valid command\n`)
      return 2
    }

    const name = step.name || step.run
    const cwd = resolve(found.baseDir, step.cwd || '.')

    if (bid && hasBatch) {
      await setBatchState(opts.home, bid, { progress: `Rebuilding: ${name.slice(0, 120)}` })
    }

    process.stdout.write(`== ${name}  (in ${cwd})\n`)
    const logPath = join(logsDir, `${formatBatchTimestamp()}-rebuild-${i + 1}.log`)
    const logFd = openSync(logPath, 'w')

    const exitCode = await new Promise<number>((resolveCode) => {
      const child = spawn(step.run, {
        shell: true,
        cwd,
        stdio: ['ignore', logFd, logFd],
      })
      child.on('error', () => resolveCode(1))
      child.on('close', (code) => resolveCode(code ?? 1))
    }).finally(() => {
      closeSync(logFd)
    })

    if (exitCode !== 0) {
      let tail = ''
      try {
        const lines = (await readFile(logPath, 'utf-8')).split(/\r?\n/)
        tail = lines.slice(-25).join('\n')
      } catch {
        // Ignore unreadable log
      }
      if (bid && hasBatch) {
        await setBatchState(opts.home, bid, { progress: `Rebuild failed: ${name.slice(0, 120)}` })
      }
      process.stderr.write(
        `dotai annotate: "${name}" failed (exit ${exitCode}). Last lines of ${logPath}:\n${tail}\n`
      )
      return 1
    }

    process.stdout.write(`   ok (log: ${logPath})\n`)
  }

  if (bid && hasBatch) {
    await setBatchState(opts.home, bid, { progress: 'Rebuilt' })
  }
  return 0
}
