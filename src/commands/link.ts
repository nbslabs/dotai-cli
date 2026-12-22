import type { CommandModule } from 'yargs'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { writeConfig, markToolLinked } from '../core/config'
import { isKnownToolId } from '../core/registry'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { compileProject } from '../core/compiler'
import type { LinkMode } from '../core/symlink'
import { withProject, type GlobalFlags } from '../utils/command'

interface LinkArgs extends GlobalFlags {
  tools?: string[]
  'dry-run'?: boolean
  force?: boolean
  backup?: boolean
  build?: boolean
  mode?: LinkMode
}

export const linkCommand: CommandModule<{}, LinkArgs> = {
  command: 'link [tools..]',
  describe: 'Create links for one or all tools',
  builder: (yargs) =>
    yargs
      .positional('tools', {
        type: 'string',
        array: true,
        description: 'Specific tools to link (e.g., claude gemini)',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would be linked without doing it',
      })
      .option('force', {
        alias: 'f',
        type: 'boolean',
        description: 'Overwrite existing files/dirs (backs up first unless --no-backup)',
      })
      .option('backup', {
        type: 'boolean',
        default: true,
        description: 'Create .dotai.bak copies before overwriting (use --no-backup to skip)',
      })
      .option('mode', {
        type: 'string',
        choices: ['auto', 'symlink', 'copy'] as const,
        description: 'Override configured link mode (auto, symlink, copy)',
      })
      .option('build', {
        type: 'boolean',
        default: true,
        description: 'Compile canonical commands/rules before linking (use --no-build to skip)',
      }),

  handler: withProject<LinkArgs>('Link', async ({ projectRoot, config, aiPath }, argv) => {
    const dryRun = Boolean(argv['dry-run'])
    const force = Boolean(argv.force)
    const backup = argv.backup !== false
    const mode: LinkMode = argv.mode || config.linkMode || 'auto'
    const toolIds = argv.tools && argv.tools.length > 0 ? argv.tools : config.tools

    for (const id of toolIds) {
      if (!isKnownToolId(id, config.customTools)) {
        logger.error(`Unknown tool: ${id}. Use \`dotai list --all\` to see available tools.`)
        process.exit(1)
      }
    }

    if (!dryRun && argv.build !== false) {
      await compileProject(aiPath, config.tools)
    }

    logger.title('dotai link')
    logger.newline()

    const plan = planLinks(projectRoot, config, toolIds)
    const applied = await applyLinkPlan(plan, { force, backup, dryRun, mode })

    let linkedCount = 0
    let skippedCount = 0
    let errorCount = 0
    const toolOk = new Map<string, boolean>()
    const toolFailed = new Map<string, boolean>()

    for (const { link, result } of applied) {
      const badge =
        result.strategy && result.strategy !== 'symlink' && result.strategy !== 'junction'
          ? pc.dim(` (${result.strategy})`)
          : ''

      switch (result.status) {
        case 'created':
        case 'backed-up-and-created':
          logger.success(`${link.relTarget} → ${link.relSource}${badge}`)
          linkedCount++
          for (const o of link.owners) toolOk.set(o, true)
          break
        case 'already-linked':
          logger.dim(`${link.relTarget} (already linked${result.strategy ? `, ${result.strategy}` : ''})`)
          linkedCount++
          for (const o of link.owners) toolOk.set(o, true)
          break
        case 'dry-run':
          logger.info(`[DRY RUN] ${link.relTarget} → ${link.relSource}`)
          linkedCount++
          break
        case 'skipped':
          logger.warn(`${link.relTarget}: ${result.message}`)
          skippedCount++
          if (link.required) for (const o of link.owners) toolFailed.set(o, true)
          break
        case 'error':
          logger.error(`${link.relTarget}: ${result.message}`, 'windows-symlinks')
          errorCount++
          for (const o of link.owners) toolFailed.set(o, true)
          break
      }
    }

    if (!dryRun) {
      for (const toolId of toolIds) {
        if (toolOk.get(toolId) && !toolFailed.get(toolId)) {
          markToolLinked(config, toolId)
        }
      }
      await writeConfig(projectRoot, config)
    }

    if (argv.json) {
      console.log(
        JSON.stringify(
          {
            linked: linkedCount,
            skipped: skippedCount,
            errors: errorCount,
            results: applied.map(({ link, result }) => ({
              target: link.relTarget,
              source: link.relSource,
              owners: link.owners,
              status: result.status,
              strategy: result.strategy,
              message: result.message,
            })),
          },
          null,
          2
        )
      )
    } else {
      logger.newline()
      logger.dim(`${linkedCount} linked  ${skippedCount} skipped  ${errorCount} errors`)
    }

    if (errorCount > 0) {
      process.exit(1)
    }
  }),
}
