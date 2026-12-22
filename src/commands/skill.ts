import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir, rm } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { pathExists, ensureDir, writeTextFile, readTextFile } from '../utils/fs'
import { resolveTool } from '../core/registry'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { installSkillFromSource } from '../core/presets'
import { withProject, validateResourceName, type GlobalFlags } from '../utils/command'

interface SkillArgs extends GlobalFlags {}

function getSkillTemplate(name: string, description?: string): string {
  return `---
description: ${description || `${name} skill`}
---

# ${name}

<!-- Describe what this skill does and when to use it -->

## Instructions

<!-- Write the skill instructions that the AI agent should follow -->
`
}

export const skillCommand: CommandModule<{}, SkillArgs> = {
  command: 'skill <subcommand>',
  describe: 'Manage reusable skill packages in .ai/skills/',
  builder: (yargs) =>
    yargs
      .command(
        'add <name>',
        'Create a new skill package or install one with --from <local-or-github>',
        (y) =>
          y
            .positional('name', {
              type: 'string',
              description: 'Skill name (kebab-case)',
              demandOption: true,
            })
            .option('description', {
              type: 'string',
              description: 'Brief description',
              alias: 'd',
            })
            .option('from', {
              type: 'string',
              description: 'Install skill from a local directory or github:owner/repo/path[@ref]',
            })
            .option('force', {
              alias: 'f',
              type: 'boolean',
              description: 'Overwrite existing files when installing with --from',
            }),
        withProject<any>('Skill add', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
          const name = argv.name as string
          const validationError = validateResourceName(name, 'Skill')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const skillPath = join(aiPath, 'skills', name)

          logger.title(`dotai skill add — ${name}`)
          logger.newline()

          if (argv.from) {
            const installed = await installSkillFromSource(
              argv.from as string,
              name,
              projectRoot,
              aiPath,
              { force: Boolean(argv.force) }
            )
            for (const f of installed) {
              logger.success(`${aiDir}/${f}`)
            }
          } else {
            if (await pathExists(skillPath)) {
              logger.warn(`Skill '${name}' already exists.`)
              return
            }

            await ensureDir(skillPath)
            await writeTextFile(join(skillPath, 'SKILL.md'), getSkillTemplate(name, argv.description))
            logger.success(`${aiDir}/skills/${name}/SKILL.md`)
          }

          const plan = planLinks(projectRoot, config)
          await applyLinkPlan(plan, {
            force: false,
            mode: config.linkMode || 'auto',
            sourcesFilter: ['skills'],
          })

          logger.newline()
          logger.success(argv.from ? `Skill '${name}' installed from ${argv.from}` : `Skill '${name}' created`)
          if (!argv.from) {
            logger.dim(`Edit ${aiDir}/skills/${name}/SKILL.md to define the skill`)
          }
        })
      )
      .command(
        'remove <name>',
        'Remove a skill package',
        (y) =>
          y
            .positional('name', { type: 'string', description: 'Skill name', demandOption: true })
            .option('yes', { type: 'boolean', description: 'Skip confirmation', alias: 'y' }),
        withProject<any>('Skill remove', async ({ aiDir, aiPath }, argv) => {
          const name = argv.name as string
          const validationError = validateResourceName(name, 'Skill')
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const skillPath = join(aiPath, 'skills', name)

          logger.title(`dotai skill remove — ${name}`)
          logger.newline()

          if (!(await pathExists(skillPath))) {
            logger.error(`Skill '${name}' not found.`)
            process.exit(1)
          }

          if (!argv.yes) {
            const { promptConfirm } = await import('../utils/prompt')
            if (!(await promptConfirm(`Delete ${aiDir}/skills/${name}/?`, false))) {
              logger.dim('Aborted.')
              return
            }
          }

          await rm(skillPath, { recursive: true, force: true })
          logger.success(`Skill '${name}' removed`)
        })
      )
      .command(
        'list',
        'List all skill packages',
        (y) => y,
        withProject<any>('Skill list', async ({ config, aiPath }, argv) => {
          const skillsPath = join(aiPath, 'skills')
          const data: { name: string; hasSkillMd: boolean; description: string }[] = []

          if (await pathExists(skillsPath)) {
            const entries = await readdir(skillsPath, { withFileTypes: true })
            const skills = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()

            for (const s of skills) {
              const mdPath = join(skillsPath, s, 'SKILL.md')
              const has = await pathExists(mdPath)
              let desc = ''
              if (has) {
                const c = await readTextFile(mdPath)
                const m = c.match(/description:\s*(.+)/i)
                if (m) desc = m[1].trim()
              }
              data.push({ name: s, hasSkillMd: has, description: desc })
            }
          }

          if (argv.json) {
            console.log(JSON.stringify(data, null, 2))
            return
          }

          logger.title('Skills')
          logger.newline()

          if (data.length === 0) {
            logger.dim('No skills found. Run `dotai skill add <name>`.')
            return
          }

          const toolsWithSkills = config.tools.filter((t) =>
            resolveTool(t, config.customTools)?.links.some((l) => l.source === 'skills')
          )

          for (const sk of data) {
            const icon = sk.hasSkillMd ? pc.green('✓') : pc.yellow('○')
            logger.plain(`${icon} ${pc.bold(sk.name)}`)
            if (sk.description) logger.dim(`  ${sk.description}`)
            if (!sk.hasSkillMd) logger.dim(`  ${pc.yellow('Missing SKILL.md')}`)
          }
          logger.newline()
          logger.dim(`${data.length} skill(s) — linked to: ${toolsWithSkills.join(', ') || 'none'}`)
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai skill --help` for usage.')
      .strict(),

  handler: async () => {},
}
