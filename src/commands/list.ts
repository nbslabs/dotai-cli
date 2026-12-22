import type { CommandModule } from 'yargs'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { readConfig, findProjectRoot, getGlobalRoot } from '../core/config'
import { getAllAvailableTools } from '../core/registry'
import { applyGlobalFlags, type GlobalFlags } from '../utils/command'

interface ListArgs extends GlobalFlags {
  all?: boolean
  details?: boolean
}

export const listCommand: CommandModule<{}, ListArgs> = {
  command: 'list',
  describe: 'List all supported tools and their status',
  builder: (yargs) =>
    yargs
      .option('all', {
        type: 'boolean',
        description: 'Show all supported tools (including optional community tools)',
      })
      .option('details', {
        type: 'boolean',
        description: 'Include full link, command, MCP, and gitignore metadata in --json output',
      }),

  handler: async (argv) => {
    try {
      const startDir = applyGlobalFlags(argv)
      const projectRoot = argv.global ? getGlobalRoot() : (await findProjectRoot(startDir)) || startDir
      const config = await readConfig(projectRoot)
      const showAll = Boolean(argv.all) || !config

      const allTools = getAllAvailableTools(config?.customTools)
      const tools = showAll
        ? allTools
        : allTools.filter((t) => config!.tools.includes(t.id))

      if (argv.json) {
        const data = tools.map((t) => ({
          id: t.id,
          name: t.name,
          dirName: t.dirName,
          docsUrl: t.docsUrl,
          optional: Boolean(t.optional),
          configured: config?.tools.includes(t.id) ?? false,
          linked: config?.links[t.id]?.linked ?? false,
          ...(argv.details
            ? {
                links: t.links,
                globalLinks: t.globalLinks || [],
                commands: t.commands || null,
                mcp: t.mcp || null,
                gitignore: t.gitignore,
              }
            : {}),
        }))
        console.log(JSON.stringify(data, null, 2))
        return
      }

      logger.title('Supported AI coding tools:')
      logger.newline()

      const header = `  ${pc.bold('ID'.padEnd(14))}${pc.bold('Name'.padEnd(20))}${pc.bold('Config Dir'.padEnd(14))}${pc.bold('Docs')}`
      logger.plain(header.trimStart())
      logger.plain(`${'─'.repeat(14)}${'─'.repeat(20)}${'─'.repeat(14)}${'─'.repeat(30)}`)

      for (const tool of tools) {
        const configured = config?.tools.includes(tool.id)
        const linked = config?.links[tool.id]?.linked

        let status = ''
        if (config) {
          if (linked) status = pc.green(' ✓')
          else if (configured) status = pc.yellow(' ○')
          else status = pc.gray(' ·')
        }

        const tierTag = tool.optional ? pc.dim(' (optional)') : ''
        logger.plain(
          `${tool.id.padEnd(14)}${tool.name.padEnd(20)}${tool.dirName.padEnd(14)}${pc.dim(tool.docsUrl)}${tierTag}${status}`
        )
      }

      logger.newline()

      if (config) {
        const configuredCount = config.tools.length
        const linkedCount = Object.values(config.links).filter((l) => l.linked).length
        logger.dim(`${configuredCount} configured, ${linkedCount} linked`)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(`List failed: ${message}`)
      process.exit(1)
    }
  },
}
