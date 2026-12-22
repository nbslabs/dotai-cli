import type { CommandModule } from 'yargs'
import { logger } from '../utils/logger'
import { writeConfig, markToolUnlinked } from '../core/config'
import { isKnownToolId } from '../core/registry'
import { planSafeUnlinks, applyUnlinkPlan } from '../core/link-planner'
import { withProject, type GlobalFlags } from '../utils/command'

interface UnlinkArgs extends GlobalFlags {
  tools?: string[]
  restore?: boolean
  'dry-run'?: boolean
}

export const unlinkCommand: CommandModule<{}, UnlinkArgs> = {
  command: 'unlink [tools..]',
  describe: 'Remove links for one or all tools',
  builder: (yargs) =>
    yargs
      .positional('tools', {
        type: 'string',
        array: true,
        description: 'Specific tools to unlink',
      })
      .option('restore', {
        type: 'boolean',
        default: true,
        description: 'Restore .dotai.bak backups after unlinking (use --no-restore to skip)',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would be unlinked',
      }),

  handler: withProject<UnlinkArgs>('Unlink', async ({ projectRoot, config }, argv) => {
    const dryRun = Boolean(argv['dry-run'])
    const restore = argv.restore !== false
    const mode = config.linkMode || 'auto'

    const unlinkingAll = !argv.tools || argv.tools.length === 0
    const toolIds = unlinkingAll ? config.tools : argv.tools!

    for (const id of toolIds) {
      if (!isKnownToolId(id, config.customTools)) {
        logger.error(`Unknown tool: ${id}`)
        process.exit(1)
      }
    }

    logger.title('dotai unlink')
    logger.newline()

    // Protect shared targets owned by remaining linked tools when unlinking a subset
    const remainingTools = unlinkingAll
      ? []
      : config.tools.filter((id) => !toolIds.includes(id) && config.links[id]?.linked)
    const plan = planSafeUnlinks(projectRoot, config, toolIds, remainingTools)
    const results = await applyUnlinkPlan(plan, { restore, dryRun, mode })

    let unlinkedCount = 0
    let skippedCount = 0

    for (const { link, result } of results) {
      switch (result.status) {
        case 'removed':
          logger.success(`Unlinked ${link.relTarget}`)
          unlinkedCount++
          break
        case 'dry-run':
          logger.info(`[DRY RUN] Would unlink ${link.relTarget}`)
          unlinkedCount++
          break
        case 'skipped':
          logger.dim(`${link.relTarget} (${result.message})`)
          skippedCount++
          break
        case 'error':
          logger.error(`${link.relTarget}: ${result.message}`)
          break
      }
    }

    if (!dryRun) {
      for (const toolId of toolIds) {
        markToolUnlinked(config, toolId)
      }
      await writeConfig(projectRoot, config)
    }

    if (argv.json) {
      console.log(JSON.stringify({ unlinked: unlinkedCount, skipped: skippedCount }, null, 2))
    } else {
      logger.newline()
      logger.dim(`${unlinkedCount} unlinked  ${skippedCount} skipped`)
    }
  }),
}
