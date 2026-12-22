import type { CommandModule } from 'yargs'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { compileProject } from '../core/compiler'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { withProject, type GlobalFlags } from '../utils/command'

interface BuildArgs extends GlobalFlags {
  check?: boolean
  'dry-run'?: boolean
  force?: boolean
}

export const buildCommand: CommandModule<{}, BuildArgs> = {
  command: 'build',
  describe: 'Compile canonical .ai/commands/ and .ai/rules/ into native tool formats',
  builder: (yargs) =>
    yargs
      .option('check', {
        type: 'boolean',
        description: 'Check for stale/missing compiled outputs and exit non-zero if out of date',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Preview compiled files without writing',
      })
      .option('force', {
        alias: 'f',
        type: 'boolean',
        description: 'Overwrite existing hand-edited files in target format directories',
      }),

  handler: withProject<BuildArgs>('Build', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const check = Boolean(argv.check)
    const dryRun = Boolean(argv['dry-run'])
    const force = Boolean(argv.force)

    const result = await compileProject(aiPath, config.tools, { check, dryRun, force })

    if (!check && !dryRun && result.changedCount > 0) {
      // Ensure links exist for newly generated directories (instructions, rules-cursor, etc.)
      const plan = planLinks(projectRoot, config)
      await applyLinkPlan(plan, {
        force: false,
        mode: config.linkMode || 'auto',
        sourcesFilter: ['commands-gemini', 'prompts', 'workflows', 'instructions', 'rules-cursor'],
      })
    }

    if (argv.json) {
      console.log(JSON.stringify(result, null, 2))
      if (check && result.staleCount > 0) process.exit(1)
      return
    }

    logger.title(check ? 'dotai build --check' : 'dotai build')
    logger.newline()

    for (const e of result.entries) {
      switch (e.status) {
        case 'created':
          logger.success(`${pc.green('+')} ${aiDir}/${e.target} ${pc.dim(`← ${e.source}`)}`)
          break
        case 'updated':
          logger.success(`${pc.cyan('↑')} ${aiDir}/${e.target} ${pc.dim(`← ${e.source}`)}`)
          break
        case 'stale':
          logger.warn(`${aiDir}/${e.target} is missing or out of date (source: ${e.source})`)
          break
        case 'skipped-manual':
          logger.dim(`skip ${aiDir}/${e.target} (manually edited; use --force to overwrite)`)
          break
        case 'unchanged':
          break
      }
    }

    const unchanged = result.entries.filter((e) => e.status === 'unchanged').length
    const skipped = result.entries.filter((e) => e.status === 'skipped-manual').length

    logger.newline()
    if (check) {
      if (result.staleCount > 0) {
        logger.error(`${result.staleCount} compiled file(s) out of date. Run \`dotai build\`.`)
        process.exit(1)
      } else {
        logger.success(`All ${unchanged} compiled file(s) up to date.`)
      }
    } else {
      logger.dim(
        `${result.changedCount} compiled  ${unchanged} unchanged${skipped > 0 ? `  ${skipped} manual-skipped` : ''}`
      )
    }
  }),
}
