import type { CommandModule } from 'yargs'
import { join } from 'path'
import { rename } from 'fs/promises'
import { logger } from '../utils/logger'
import { writeConfig } from '../core/config'
import { planLinks, applyLinkPlan, applyUnlinkPlan } from '../core/link-planner'
import { pathExists } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface ConfigArgs extends GlobalFlags {}

export const configCommand: CommandModule<{}, ConfigArgs> = {
  command: 'config <subcommand>',
  describe: 'View and modify .dotai.json settings',
  builder: (yargs) =>
    yargs
      .command(
        'get <key>',
        'Get a config value',
        (y) =>
          y.positional('key', {
            type: 'string',
            description: 'Config key (e.g. "aiDir", "tools", "linkMode")',
            demandOption: true,
          }),
        withProject<any>('Config get', async ({ config }, argv) => {
          const key = argv.key as string
          const value = (config as unknown as Record<string, unknown>)[key]

          if (value === undefined) {
            logger.warn(`Key '${key}' not found in .dotai.json`)
            logger.dim(`Available keys: ${Object.keys(config).join(', ')}`)
            process.exit(1)
          }

          console.log(typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value))
        })
      )
      .command(
        'set <key> <value>',
        'Set a config value (aiDir safely relocates and re-links)',
        (y) =>
          y
            .positional('key', { type: 'string', description: 'Config key', demandOption: true })
            .positional('value', { type: 'string', description: 'Value to set', demandOption: true }),
        withProject<any>('Config set', async ({ projectRoot, config }, argv) => {
          const key = argv.key as string
          const rawValue = argv.value as string

          const allowedKeys = ['aiDir', 'gitignore', 'linkMode']
          if (!allowedKeys.includes(key)) {
            logger.error(`Cannot set '${key}'. Allowed keys: ${allowedKeys.join(', ')}`)
            logger.dim('Use `dotai add/remove` for tools, `dotai mcp add/remove` for MCP servers.')
            process.exit(1)
          }

          if (key === 'linkMode') {
            if (!['auto', 'symlink', 'copy'].includes(rawValue)) {
              logger.error(`Invalid linkMode '${rawValue}'. Must be: auto | symlink | copy`)
              process.exit(1)
            }
            config.linkMode = rawValue as 'auto' | 'symlink' | 'copy'
            await writeConfig(projectRoot, config)
            logger.success(`Set linkMode = "${rawValue}"`)
            logger.dim('Run `dotai link --force` to re-create links with the new mode.')
            return
          }

          if (key === 'gitignore') {
            if (rawValue !== 'true' && rawValue !== 'false') {
              logger.error(`Invalid boolean value for gitignore: '${rawValue}' (use true or false)`)
              process.exit(1)
            }
            config.gitignore = rawValue === 'true'
            await writeConfig(projectRoot, config)
            logger.success(`Set gitignore = ${config.gitignore}`)
            return
          }

          if (key === 'aiDir') {
            const newAiDir = rawValue.trim()
            if (!newAiDir || newAiDir.includes('..') || newAiDir.startsWith('/') || newAiDir.startsWith('\\')) {
              logger.error(`Invalid aiDir '${rawValue}': must be a relative directory name inside the project`)
              process.exit(1)
            }
            if (newAiDir === config.aiDir) {
              logger.dim(`aiDir is already "${newAiDir}".`)
              return
            }

            const oldPath = join(projectRoot, config.aiDir)
            const newPath = join(projectRoot, newAiDir)
            if (await pathExists(newPath)) {
              logger.error(`Target directory '${newAiDir}' already exists.`)
              process.exit(1)
            }

            const mode = config.linkMode || 'auto'

            // 1. Unlink old paths cleanly
            const oldPlan = planLinks(projectRoot, config)
            await applyUnlinkPlan(oldPlan, { restore: false, mode })

            // 2. Move directory if it exists
            if (await pathExists(oldPath)) {
              await rename(oldPath, newPath)
              logger.success(`Moved ${config.aiDir}/ → ${newAiDir}/`)
            }

            // 3. Update config and re-link
            config.aiDir = newAiDir
            await writeConfig(projectRoot, config)

            const newPlan = planLinks(projectRoot, config)
            await applyLinkPlan(newPlan, { force: true, backup: false, mode })
            logger.success(`Set aiDir = "${newAiDir}" and updated all links`)
          }
        })
      )
      .command(
        'show',
        'Show the full .dotai.json configuration',
        (y) => y,
        withProject<any>('Config show', async ({ config }, argv) => {
          if (!argv.json) {
            logger.title('dotai configuration')
            logger.newline()
          }
          console.log(JSON.stringify(config, null, 2))
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai config --help` for usage.')
      .strict(),

  handler: async () => {},
}
