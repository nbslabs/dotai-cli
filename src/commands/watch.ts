import type { CommandModule } from 'yargs'
import { watch as fsWatch } from 'fs'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { compileProject } from '../core/compiler'
import { planLinks, verifyLinkPlan } from '../core/link-planner'
import { createSymlink } from '../core/symlink'
import { withProject, type GlobalFlags } from '../utils/command'

interface WatchArgs extends GlobalFlags {
  build?: boolean
  debounce?: number
}

const IGNORED_PREFIXES = [
  '_upgrade',
  '.dotai-manifest.json',
  'commands-gemini',
  'prompts',
  'workflows',
  'instructions',
  'rules-cursor',
]

function isIgnoredChange(filename: string | null): boolean {
  if (!filename) return false
  const normalized = filename.replace(/\\/g, '/')
  return IGNORED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  )
}

export const watchCommand: CommandModule<{}, WatchArgs> = {
  command: 'watch',
  describe: 'Watch .ai/ for changes, rebuild compiled tool formats, and keep links/copies synced',
  builder: (yargs) =>
    yargs
      .option('build', {
        type: 'boolean',
        default: true,
        description: 'Recompile canonical commands/rules on change (use --no-build to disable)',
      })
      .option('debounce', {
        type: 'number',
        default: 250,
        description: 'Debounce interval in milliseconds',
      }),

  handler: withProject<WatchArgs>('Watch', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const shouldBuild = argv.build !== false
    const debounceMs = Number(argv.debounce) || 250
    const mode = config.linkMode || 'auto'

    const syncNow = async (reason: string) => {
      const ts = new Date().toLocaleTimeString()
      let compiledCount = 0

      if (shouldBuild) {
        const compiled = await compileProject(aiPath, config.tools)
        compiledCount = compiled.changedCount
      }

      const plan = planLinks(projectRoot, config)
      const verified = await verifyLinkPlan(plan, { mode })
      let repaired = 0

      for (const { link, status, sourceExists } of verified) {
        if (!link.required && !sourceExists) continue
        if (status.status === 'missing' || status.status === 'broken' || status.status === 'stale-copy') {
          const res = await createSymlink(link.source, link.target, {
            force: true,
            backup: false,
            mode,
            relSourceLabel: link.relSource,
          })
          if (res.status === 'created' || res.status === 'backed-up-and-created') {
            repaired++
          }
        }
      }

      if (compiledCount > 0 || repaired > 0) {
        logger.success(
          `${pc.dim(`[${ts}]`)} ${reason} — ${compiledCount} compiled, ${repaired} link(s) refreshed`
        )
      }
    }

    logger.title('dotai watch')
    logger.newline()
    logger.info(`Watching ${aiDir}/ (mode: ${mode}, build: ${shouldBuild ? 'on' : 'off'})`)
    logger.dim('Press Ctrl+C to stop.')
    logger.newline()

    await syncNow('Initial sync')

    let timer: ReturnType<typeof setTimeout> | null = null
    let running = false
    let pendingReason: string | null = null

    const trigger = (reason: string) => {
      pendingReason = reason
      if (timer) clearTimeout(timer)
      timer = setTimeout(async () => {
        if (running) return
        running = true
        const r = pendingReason || 'Change detected'
        pendingReason = null
        try {
          await syncNow(r)
        } catch (err) {
          logger.error(`Sync error: ${err instanceof Error ? err.message : String(err)}`)
        } finally {
          running = false
          if (pendingReason) trigger(pendingReason)
        }
      }, debounceMs)
    }

    const watcher = fsWatch(aiPath, { recursive: true }, (_event, filename) => {
      const name = filename ? String(filename) : null
      if (isIgnoredChange(name)) return
      trigger(name ? `Changed ${name.replace(/\\/g, '/')}` : 'Change detected')
    })

    // Periodic link check every 5s catches external deletions (e.g. git clean / branch switch)
    const interval = setInterval(() => {
      if (!running) {
        syncNow('Link check').catch(() => {})
      }
    }, 5000)

    await new Promise<void>((resolve) => {
      const shutdown = () => {
        clearInterval(interval)
        if (timer) clearTimeout(timer)
        watcher.close()
        logger.newline()
        logger.dim('Stopped watching.')
        resolve()
      }
      process.once('SIGINT', shutdown)
      process.once('SIGTERM', shutdown)
    })
  }),
}
