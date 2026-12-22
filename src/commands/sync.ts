import type { CommandModule } from 'yargs'
import { logger } from '../utils/logger'
import { writeConfig, markToolLinked } from '../core/config'
import { isKnownToolId } from '../core/registry'
import { createSymlink, removeSymlink } from '../core/symlink'
import { planLinks, planSafeUnlinks, verifyLinkPlan } from '../core/link-planner'
import { compileProject } from '../core/compiler'
import { withProject, type GlobalFlags } from '../utils/command'

interface SyncArgs extends GlobalFlags {
  tools?: string
  build?: boolean
  'dry-run'?: boolean
}

export const syncCommand: CommandModule<{}, SyncArgs> = {
  command: 'sync',
  describe: 'Re-evaluate and repair all links',
  builder: (yargs) =>
    yargs
      .option('tools', {
        type: 'string',
        description: 'Sync specific tools only (comma-separated)',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would change',
      })
      .option('build', {
        type: 'boolean',
        default: true,
        description: 'Compile canonical commands/rules before syncing (use --no-build to skip)',
      }),

  handler: withProject<SyncArgs>('Sync', async ({ projectRoot, config, aiPath }, argv) => {
    const dryRun = Boolean(argv['dry-run'])
    const mode = config.linkMode || 'auto'
    const requestedTools = argv.tools
      ? argv.tools.split(',').map((t) => t.trim()).filter(Boolean)
      : config.tools

    if (!dryRun && argv.build !== false) {
      await compileProject(aiPath, config.tools)
    }

    logger.title('dotai sync')
    logger.newline()

    let fixed = 0
    let removed = 0
    let unchanged = 0
    let blocked = 0

    const validRequested: string[] = []
    for (const id of requestedTools) {
      if (!isKnownToolId(id, config.customTools)) {
        logger.warn(`Unknown tool: ${id}, skipping`)
      } else {
        validRequested.push(id)
      }
    }

    const configuredToSync = validRequested.filter((id) => config.tools.includes(id))
    const unconfiguredToClean = validRequested.filter((id) => !config.tools.includes(id))

    // 1. Clean stale links for unconfigured tools (NEVER touching targets owned by configured tools)
    if (unconfiguredToClean.length > 0) {
      const safeStalePlan = planSafeUnlinks(projectRoot, config, unconfiguredToClean, config.tools)
      const verifiedStale = await verifyLinkPlan(safeStalePlan, { mode })
      for (const { link, status } of verifiedStale) {
        if (status.status === 'valid' || status.status === 'broken') {
          if (dryRun) {
            logger.info(`[DRY RUN] Would remove stale link: ${link.relTarget}`)
          } else {
            await removeSymlink(link.target, { expectedSource: link.source, mode })
            logger.success(`Removed stale link: ${link.relTarget}`)
          }
          removed++
        }
      }
    }

    // 2. Verify and fix configured tools (deduplicated + parallel verify)
    const plan = planLinks(projectRoot, config, configuredToSync)
    const verified = await verifyLinkPlan(plan, { mode })
    const toolHasLinks = new Map<string, boolean>()

    for (const { link, status, sourceExists } of verified) {
      if (!link.required && !sourceExists) continue

      switch (status.status) {
        case 'valid':
          unchanged++
          for (const o of link.owners) toolHasLinks.set(o, true)
          break
        case 'missing':
        case 'broken':
        case 'wrong-target':
        case 'stale-copy':
          if (dryRun) {
            logger.info(`[DRY RUN] Would fix: ${link.relTarget} → ${link.relSource}`)
            fixed++
          } else {
            if (status.status !== 'missing' && status.status !== 'stale-copy') {
              await removeSymlink(link.target, { restore: false, expectedSource: link.source, mode })
            }
            const res = await createSymlink(link.source, link.target, {
              force: true,
              backup: false,
              mode,
            })
            if (res.status === 'created' || res.status === 'backed-up-and-created' || res.status === 'already-linked') {
              logger.success(`Fixed: ${link.relTarget} → ${link.relSource}`)
              fixed++
              for (const o of link.owners) toolHasLinks.set(o, true)
            } else {
              logger.error(`Failed to fix ${link.relTarget}: ${res.message}`, 'windows-symlinks')
              blocked++
            }
          }
          break
        case 'not-symlink':
          logger.warn(`${link.relTarget} is a real file, not a link. Use \`dotai link --force\` to replace.`)
          blocked++
          break
      }
    }

    if (!dryRun) {
      for (const toolId of configuredToSync) {
        if (toolHasLinks.get(toolId)) {
          markToolLinked(config, toolId)
        }
      }
      await writeConfig(projectRoot, config)
    }

    if (argv.json) {
      console.log(JSON.stringify({ fixed, removed, unchanged, blocked }, null, 2))
    } else {
      logger.newline()
      logger.dim(`${fixed} fixed  ${removed} removed  ${unchanged} unchanged${blocked > 0 ? `  ${blocked} blocked` : ''}`)
    }

    if (blocked > 0) {
      process.exit(1)
    }
  }),
}
