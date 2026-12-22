import type { CommandModule } from 'yargs'
import { join } from 'path'
import { rm } from 'fs/promises'
import { logger } from '../utils/logger'
import { writeConfig } from '../core/config'
import { resolveTool, isKnownToolId } from '../core/registry'
import { planSafeUnlinks, applyUnlinkPlan } from '../core/link-planner'
import { promptConfirm } from '../utils/prompt'
import { pathExists } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface RemoveArgs extends GlobalFlags {
  tool: string
  'keep-files'?: boolean
  purge?: boolean
}

export const removeCommand: CommandModule<{}, RemoveArgs> = {
  command: 'remove <tool>',
  describe: 'Remove a tool from the project config and clean up links',
  builder: (yargs) =>
    yargs
      .positional('tool', {
        type: 'string',
        description: 'Tool ID to remove',
        demandOption: true,
      })
      .option('keep-files', {
        type: 'boolean',
        description: 'Remove from config only, leave links in place',
      })
      .option('purge', {
        type: 'boolean',
        description: 'Also delete generated source files from .ai/ (destructive)',
      }),

  handler: withProject<RemoveArgs>('Remove', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const toolId = argv.tool

    if (!isKnownToolId(toolId, config.customTools)) {
      logger.error(`Unknown tool: ${toolId}`)
      process.exit(1)
    }

    if (!config.tools.includes(toolId)) {
      logger.warn(`Tool '${toolId}' is not configured in this project.`)
      return
    }

    const tool = resolveTool(toolId, config.customTools)!
    const remainingTools = config.tools.filter((t) => t !== toolId)

    logger.title(`dotai remove ${toolId}`)
    logger.newline()

    // Unlink ONLY targets not owned by any remaining configured tool
    if (!argv['keep-files']) {
      logger.plain(`Unlinking ${tool.name}...`)
      const safePlan = planSafeUnlinks(projectRoot, config, [toolId], remainingTools)
      const results = await applyUnlinkPlan(safePlan, {
        restore: true,
        mode: config.linkMode || 'auto',
      })

      for (const { link, result } of results) {
        if (result.status === 'removed') {
          logger.success(`Unlinked ${link.relTarget}`)
        }
      }
    }

    // Purge tool-specific files (protecting files shared with remaining tools, e.g. gemini.json)
    if (argv.purge) {
      const confirmed = await promptConfirm(
        `⚠ This will DELETE tool-specific files from ${aiDir}/. Continue?`,
        false
      )

      if (confirmed) {
        const remainingSources = new Set<string>()
        for (const remId of remainingTools) {
          const remTool = resolveTool(remId, config.customTools)
          if (!remTool) continue
          for (const l of remTool.links) remainingSources.add(l.source)
        }

        for (const file of tool.toolSpecificFiles) {
          if (remainingSources.has(file)) {
            logger.dim(`Kept ${aiDir}/${file} (still used by another configured tool)`)
            continue
          }
          const filePath = join(aiPath, file)
          if (await pathExists(filePath)) {
            await rm(filePath, { recursive: true, force: true })
            logger.success(`Deleted ${aiDir}/${file}`)
          }
        }
      }
    }

    config.tools = remainingTools
    delete config.links[toolId]
    await writeConfig(projectRoot, config)

    logger.newline()
    logger.success(`Removed ${tool.name} from project.`)
  }),
}
