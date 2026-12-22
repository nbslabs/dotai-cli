import type { CommandModule } from 'yargs'
import { basename } from 'path'
import { logger } from '../utils/logger'
import { writeConfig, markToolLinked } from '../core/config'
import { resolveTool, isKnownToolId, getGitignoreEntries } from '../core/registry'
import { scaffoldAiDir, updateGitignore } from '../core/scaffold'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { withProject, type GlobalFlags } from '../utils/command'

interface AddArgs extends GlobalFlags {
  tool: string
  link?: boolean
  'dry-run'?: boolean
}

export const addCommand: CommandModule<{}, AddArgs> = {
  command: 'add <tool>',
  describe: 'Add a new tool to an already-initialized project',
  builder: (yargs) =>
    yargs
      .positional('tool', {
        type: 'string',
        description: 'Tool ID (core: claude, gemini, copilot, antigravity; optional: codex, cursor, windsurf, kiro, opencode, zed, cline)',
        demandOption: true,
      })
      .option('link', {
        type: 'boolean',
        description: 'Auto-link after adding (use --no-link to skip)',
        default: true,
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Preview only',
      }),

  handler: withProject<AddArgs>('Add', async ({ projectRoot, config, aiDir }, argv) => {
    const toolId = argv.tool
    const dryRun = Boolean(argv['dry-run'])

    if (!isKnownToolId(toolId, config.customTools)) {
      logger.error(`Unknown tool: ${toolId}. Use \`dotai list --all\` to see available tools.`)
      process.exit(1)
    }

    if (config.tools.includes(toolId)) {
      logger.warn(`Tool '${toolId}' is already configured.`)
      return
    }

    const tool = resolveTool(toolId, config.customTools)!

    logger.title(`dotai add ${toolId}`)
    logger.newline()

    if (dryRun) {
      logger.info(`[DRY RUN] Would add ${tool.name} to project config`)
    }

    config.tools.push(toolId)
    config.links[toolId] = { linked: false }

    logger.plain('Creating tool-specific files...')
    await scaffoldAiDir(projectRoot, {
      projectName: basename(projectRoot),
      projectDescription: '',
      aiDir,
      tools: [toolId],
      dryRun,
    })

    if (argv.link !== false) {
      logger.newline()
      logger.plain(`Linking ${tool.name}...`)

      const plan = planLinks(projectRoot, config, [toolId])
      const applied = await applyLinkPlan(plan, {
        force: false,
        dryRun,
        mode: config.linkMode || 'auto',
      })

      let ok = false
      let failed = false
      for (const { link, result } of applied) {
        if (result.status === 'created' || result.status === 'already-linked') {
          logger.success(`${link.relTarget} → ${link.relSource}`)
          ok = true
        } else if (result.status === 'dry-run') {
          logger.info(`[DRY RUN] Would link ${link.relTarget} → ${link.relSource}`)
        } else if (result.status === 'error') {
          logger.error(`${link.relTarget}: ${result.message}`, 'windows-symlinks')
          failed = true
        } else if (result.status === 'skipped') {
          logger.warn(`${link.relTarget}: ${result.message}`)
          if (link.required) failed = true
        }
      }

      if (!dryRun && ok && !failed) {
        markToolLinked(config, toolId)
      }
    }

    if (!dryRun) {
      await writeConfig(projectRoot, config)

      if (config.gitignore !== false) {
        const entries = getGitignoreEntries([toolId], config.customTools)
        const added = await updateGitignore(projectRoot, entries)
        if (added > 0) {
          logger.success(`Updated .gitignore (+${added} entries)`)
        }
      }
    }

    logger.newline()
    logger.success(dryRun ? `[DRY RUN] Would add ${tool.name}.` : `Added ${tool.name} to project.`)
  }),
}
