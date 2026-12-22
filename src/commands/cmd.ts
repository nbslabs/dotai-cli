import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir, rm } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { getCommandTargets, type CommandFormat } from '../core/registry'
import { pathExists, ensureDir, writeTextFile } from '../utils/fs'
import { withProject, validateResourceName, type GlobalFlags } from '../utils/command'

interface CmdArgs extends GlobalFlags {}

interface CmdRenderOpts {
  name: string
  description?: string
  argsHint?: string
}

function renderCommandTemplate(format: CommandFormat, opts: CmdRenderOpts): string {
  const desc = opts.description || `${opts.name} command`
  const hint = opts.argsHint

  switch (format) {
    case 'claude-md': {
      const hintLine = hint ? `\nargument-hint: "${hint}"` : ''
      return `---
description: "${desc}"${hintLine}
---

# /${opts.name}

<!-- Describe what this command does -->

## Steps

1. <!-- First step -->
2. <!-- Second step -->
3. <!-- Third step -->

$ARGUMENTS
`
    }
    case 'gemini-toml':
      return `description = "${desc}"
prompt = """
<!-- Describe what this command does -->

{{args}}
"""
`
    case 'antigravity-md':
      return `---
description: "${desc}"
---

# ${opts.name} Workflow

<!-- Define the workflow steps for Antigravity -->

1. <!-- First step -->
2. <!-- Second step -->
3. <!-- Third step -->
`
    case 'copilot-prompt': {
      const inputPlaceholder = hint ? `\nTarget: \${input:args:${hint}}\n` : ''
      return `---
mode: agent
description: "${desc}"
---

<!-- Describe the purpose and context for this prompt -->${inputPlaceholder}
`
    }
  }
}

function toBaseName(name: string): string {
  return name
    .replace(/\.prompt\.md$/, '')
    .replace(/\.toml$/, '')
    .replace(/\.md$/, '')
}

export const cmdCommand: CommandModule<{}, CmdArgs> = {
  command: 'cmd <subcommand>',
  describe: 'Manage custom slash commands across all enabled tools',
  builder: (yargs) =>
    yargs
      .command(
        'add <name>',
        'Create a new slash command across all enabled tool formats',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'Command name (lowercase kebab-case, e.g. "run-tests")',
              demandOption: true,
            })
            .option('description', {
              alias: 'd',
              type: 'string',
              description: 'Command description for frontmatter / metadata',
            })
            .option('args-hint', {
              alias: 'a',
              type: 'string',
              description: 'Argument hint (e.g. "<feature-name>")',
            }),
        withProject<any>('Cmd add', async ({ projectRoot, config, aiDir }, argv) => {
          const baseName = toBaseName(argv.name as string)
          const validationError = validateResourceName(baseName, 'Command')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const targets = getCommandTargets(config.tools)

          logger.title(`dotai cmd add — ${baseName}`)
          logger.newline()

          if (targets.length === 0) {
            logger.warn('No tools are configured that use commands.')
            logger.dim('Enable a tool first: dotai add claude|gemini|antigravity|copilot')
            return
          }

          let createdCount = 0

          for (const target of targets) {
            const dirPath = join(projectRoot, aiDir, target.dir)
            const fileName = `${baseName}${target.ext}`
            const filePath = join(dirPath, fileName)

            await ensureDir(dirPath)

            if (await pathExists(filePath)) {
              logger.warn(`${target.label}/${fileName} already exists`)
            } else {
              const content = renderCommandTemplate(target.format, {
                name: baseName,
                description: argv.description,
                argsHint: argv['args-hint'],
              })
              await writeTextFile(filePath, content)
              logger.success(`${aiDir}/${target.label}/${fileName}`)
              createdCount++
            }
          }

          logger.newline()
          if (createdCount > 0) {
            logger.success(`Command '/${baseName}' created in ${createdCount} format(s)`)
            logger.dim('Edit the file(s) to define the command behavior')
          } else {
            logger.warn('All files already existed — nothing created')
          }
        })
      )
      .command(
        'remove <name>',
        'Remove a slash command from all formats',
        (y) =>
          y
            .positional('name', { type: 'string', description: 'Command name', demandOption: true })
            .option('yes', { type: 'boolean', description: 'Skip confirmation', alias: 'y' }),
        withProject<any>('Cmd remove', async ({ projectRoot, aiDir }, argv) => {
          const baseName = toBaseName(argv.name as string)
          const validationError = validateResourceName(baseName, 'Command')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          logger.title(`dotai cmd remove — ${baseName}`)
          logger.newline()

          const filesToDelete: { path: string; label: string }[] = []

          for (const target of getCommandTargets()) {
            const fileName = `${baseName}${target.ext}`
            const filePath = join(projectRoot, aiDir, target.dir, fileName)
            if (await pathExists(filePath)) {
              filesToDelete.push({ path: filePath, label: `${target.label}/${fileName}` })
            }
          }

          if (filesToDelete.length === 0) {
            logger.error(`Command '${baseName}' not found in any format.`)
            process.exit(1)
          }

          if (!argv.yes) {
            const { promptConfirm } = await import('../utils/prompt')
            const fileList = filesToDelete.map((f) => f.label).join(', ')
            if (!(await promptConfirm(`Delete /${baseName} (${fileList})?`, false))) {
              logger.dim('Aborted.')
              return
            }
          }

          for (const file of filesToDelete) {
            await rm(file.path, { force: true })
            logger.success(`Removed ${file.label}`)
          }
        })
      )
      .command(
        'list',
        'List all slash commands across all formats',
        (y) => y,
        withProject<any>('Cmd list', async ({ projectRoot, aiDir }, argv) => {
          const allTargets = getCommandTargets()
          const commandMap = new Map<string, { dir: string; ext: string; label: string }[]>()

          for (const target of allTargets) {
            const dirPath = join(projectRoot, aiDir, target.dir)
            if (!(await pathExists(dirPath))) continue
            const entries = await readdir(dirPath)
            const matching = entries.filter((e) => e.endsWith(target.ext))
            for (const file of matching) {
              const base = file.slice(0, -target.ext.length)
              if (!commandMap.has(base)) commandMap.set(base, [])
              commandMap.get(base)!.push({ dir: target.dir, ext: target.ext, label: target.label })
            }
          }

          const sortedNames = Array.from(commandMap.keys()).sort()
          const data = sortedNames.map((name) => ({
            name,
            formats: commandMap.get(name)!.map((t) => ({ dir: t.dir, ext: t.ext })),
          }))

          if (argv.json) {
            console.log(JSON.stringify(data, null, 2))
            return
          }

          logger.title('Commands')
          logger.newline()

          if (data.length === 0) {
            logger.dim('No commands found. Run `dotai cmd add <name>`.')
            return
          }

          const extColors: Record<string, (s: string) => string> = {
            '.md': pc.cyan,
            '.toml': pc.yellow,
            '.prompt.md': pc.magenta,
          }

          for (const cmd of data) {
            const formats = cmd.formats.map((f) => {
              const colorFn = extColors[f.ext] || pc.white
              return colorFn(`${f.dir}/${f.ext}`)
            })
            logger.plain(`${pc.bold(`/${cmd.name}`)}  ${pc.dim(`[${formats.join(', ')}]`)}`)
          }

          logger.newline()
          logger.dim(`${data.length} command(s)`)
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai cmd --help` for usage.')
      .strict(),

  handler: async () => {},
}
