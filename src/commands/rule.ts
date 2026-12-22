import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir, rm } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { pathExists, ensureDir, writeTextFile, readTextFile } from '../utils/fs'
import { withProject, validateResourceName, type GlobalFlags } from '../utils/command'

interface RuleArgs extends GlobalFlags {}

function getRuleTemplate(name: string, alwaysApply: boolean, description?: string): string {
  const desc = description || `${name} rules`
  return `---
description: ${desc}
alwaysApply: ${alwaysApply}
---

# ${name.charAt(0).toUpperCase() + name.slice(1)} Rules

<!-- Add your coding rules here -->
`
}

export const ruleCommand: CommandModule<{}, RuleArgs> = {
  command: 'rule <subcommand>',
  describe: 'Manage coding rules in .ai/rules/',
  builder: (yargs) =>
    yargs
      .command(
        'add <name>',
        'Create a new rule file',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'Rule name (lowercase kebab-case, e.g. "api-conventions")',
              demandOption: true,
            })
            .option('description', {
              alias: 'd',
              type: 'string',
              description: 'Rule description for YAML frontmatter',
            })
            .option('always', {
              type: 'boolean',
              description: 'Always apply this rule (alwaysApply: true)',
              default: false,
            }),
        withProject<any>('Rule add', async ({ aiDir, aiPath }, argv) => {
          const rawName = (argv.name as string).replace(/\.md$/, '')
          const validationError = validateResourceName(rawName, 'Rule')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const rulesPath = join(aiPath, 'rules')
          const fileName = `${rawName}.md`
          const filePath = join(rulesPath, fileName)

          logger.title(`dotai rule add — ${rawName}`)
          logger.newline()

          if (await pathExists(filePath)) {
            logger.warn(`Rule '${fileName}' already exists.`)
            return
          }

          await ensureDir(rulesPath)
          await writeTextFile(filePath, getRuleTemplate(rawName, Boolean(argv.always), argv.description))
          logger.success(`${aiDir}/rules/${fileName}`)
          logger.newline()
          logger.dim(`Edit ${aiDir}/rules/${fileName} to define the rule`)
        })
      )
      .command(
        'remove <name>',
        'Remove a rule file',
        (y) =>
          y
            .positional('name', { type: 'string', description: 'Rule file name', demandOption: true })
            .option('yes', { type: 'boolean', description: 'Skip confirmation', alias: 'y' }),
        withProject<any>('Rule remove', async ({ aiDir, aiPath }, argv) => {
          const rawName = (argv.name as string).replace(/\.md$/, '')
          const validationError = validateResourceName(rawName, 'Rule')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const fileName = `${rawName}.md`
          const filePath = join(aiPath, 'rules', fileName)

          logger.title(`dotai rule remove — ${rawName}`)
          logger.newline()

          if (!(await pathExists(filePath))) {
            logger.error(`Rule '${fileName}' not found.`)
            process.exit(1)
          }

          if (!argv.yes) {
            const { promptConfirm } = await import('../utils/prompt')
            if (!(await promptConfirm(`Delete ${aiDir}/rules/${fileName}?`, false))) {
              logger.dim('Aborted.')
              return
            }
          }

          await rm(filePath, { force: true })
          logger.success(`Rule '${fileName}' removed`)
        })
      )
      .command(
        'list',
        'List all rule files',
        (y) => y,
        withProject<any>('Rule list', async ({ aiPath }, argv) => {
          const rulesPath = join(aiPath, 'rules')

          const data: { name: string; description: string; alwaysApply: boolean }[] = []

          if (await pathExists(rulesPath)) {
            const entries = await readdir(rulesPath)
            const ruleFiles = entries.filter((e) => e.endsWith('.md')).sort()

            for (const file of ruleFiles) {
              const content = await readTextFile(join(rulesPath, file))
              const descMatch = content.match(/description:\s*(.+)/i)
              const alwaysMatch = content.match(/alwaysApply:\s*(true|false)/i)
              data.push({
                name: file,
                description: descMatch ? descMatch[1].trim() : '',
                alwaysApply: alwaysMatch ? alwaysMatch[1] === 'true' : false,
              })
            }
          }

          if (argv.json) {
            console.log(JSON.stringify(data, null, 2))
            return
          }

          logger.title('Rules')
          logger.newline()

          if (data.length === 0) {
            logger.dim('No rules found. Run `dotai rule add <name>`.')
            return
          }

          for (const rule of data) {
            const badge = rule.alwaysApply ? pc.green(' [always]') : pc.gray(' [on-demand]')
            logger.plain(`${pc.bold(rule.name)}${badge}`)
            if (rule.description) logger.dim(`  ${rule.description}`)
          }
          logger.newline()
          logger.dim(`${data.length} rule(s)`)
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai rule --help` for usage.')
      .strict(),

  handler: async () => {},
}
