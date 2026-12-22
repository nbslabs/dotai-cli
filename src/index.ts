import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import pc from 'picocolors'

import { initCommand } from './commands/init'
import { linkCommand } from './commands/link'
import { unlinkCommand } from './commands/unlink'
import { statusCommand } from './commands/status'
import { addCommand } from './commands/add'
import { removeCommand } from './commands/remove'
import { listCommand } from './commands/list'
import { syncCommand } from './commands/sync'
import { doctorCommand } from './commands/doctor'
import { statsCommand } from './commands/stats'
import { buildCommand } from './commands/build'
import { checkCommand } from './commands/check'
import { hooksCommand } from './commands/hooks'
import { watchCommand } from './commands/watch'
import { packCommand } from './commands/pack'
import { importCommand } from './commands/import'
import { ejectCommand } from './commands/eject'
import { knowledgeCommand } from './commands/knowledge'
import { sddCommand } from './commands/sdd'
import { annotateCommand } from './commands/annotate'
import { upgradeCommand } from './commands/upgrade'
import { mcpCommand } from './commands/mcp'
import { skillCommand } from './commands/skill'
import { ruleCommand } from './commands/rule'
import { cmdCommand } from './commands/cmd'
import { configCommand } from './commands/config-cmd'
import { readConfig, findProjectRoot, getGlobalRoot } from './core/config'
import { planLinks, verifyLinkPlan } from './core/link-planner'
import { logger } from './utils/logger'
import { applyGlobalFlags, type GlobalFlags } from './utils/command'
import { checkForUpdates } from './utils/update-notifier'
import { VERSION } from './version'

async function runDefaultSummary(argv: GlobalFlags): Promise<void> {
  const startDir = applyGlobalFlags(argv)
  const projectRoot = argv.global ? getGlobalRoot() : (await findProjectRoot(startDir)) || startDir
  const config = await readConfig(projectRoot)

  if (!config) {
    const next = argv.global ? 'dotai init --global' : 'dotai init'
    if (argv.json) {
      console.log(JSON.stringify({ initialized: false, version: VERSION, nextStep: next }, null, 2))
      return
    }
    logger.title(`dotai v${VERSION}`)
    logger.newline()
    logger.dim('This project is not initialized with dotai yet.')
    logger.newline()
    logger.info('Get started:')
    logger.plain(`  ${pc.cyan(`${next} --detect`)}   Initialize .ai/, auto-detect stack, and link tools`)
    logger.plain(`  ${pc.cyan('dotai --help')}         See all available commands`)
    return
  }

  const plan = planLinks(projectRoot, config)
  const verified = await verifyLinkPlan(plan, { mode: config.linkMode || 'auto' })
  const active = verified.filter((v) => v.link.required || v.sourceExists)
  const validCount = active.filter((v) => v.status.status === 'valid').length
  const brokenCount = active.length - validCount

  const nextStep =
    brokenCount > 0
      ? 'dotai doctor --fix'
      : !config.knowledge?.enabled
        ? 'dotai knowledge init'
        : 'dotai check'

  if (argv.json) {
    console.log(
      JSON.stringify(
        {
          initialized: true,
          version: VERSION,
          tools: config.tools,
          linkMode: config.linkMode || 'auto',
          links: { valid: validCount, broken: brokenCount, total: active.length },
          nextStep,
        },
        null,
        2
      )
    )
    return
  }

  logger.title(`dotai v${VERSION}`)
  logger.newline()
  logger.info(`Tools:  ${config.tools.join(', ') || 'none'}`)
  logger.info(
    `Links:  ${brokenCount === 0 ? pc.green(`${validCount}/${active.length} healthy`) : pc.yellow(`${validCount}/${active.length} healthy (${brokenCount} need attention)`)}`
  )
  logger.newline()
  logger.dim(`Suggested next step: ${pc.cyan(nextStep)}`)
  logger.dim('Run `dotai --help` for all commands.')
}

async function main(): Promise<void> {
  const cli = yargs(hideBin(process.argv))
    .scriptName('dotai')
    .usage('$0 [command] [options]')
    .parserConfiguration({ 'populate--': true })
    .version(VERSION)
    .alias('v', 'version')
    .help()
    .alias('h', 'help')
    .option('cwd', {
      type: 'string',
      description: 'Run as if started in this directory',
    })
    .option('global', {
      alias: 'g',
      type: 'boolean',
      description: 'Target user-level ~/.ai/ configuration',
    })
    .option('quiet', {
      alias: 'q',
      type: 'boolean',
      description: 'Suppress non-essential output',
    })
    .option('json', {
      type: 'boolean',
      description: 'Output machine-readable JSON where supported',
    })
    .command(
      '$0',
      'Show project summary and suggested next step',
      (y) => y,
      async (argv) => {
        await runDefaultSummary(argv as GlobalFlags)
      }
    )
    .command(initCommand)
    .command(linkCommand)
    .command(unlinkCommand)
    .command(statusCommand)
    .command(addCommand)
    .command(removeCommand)
    .command(listCommand)
    .command(syncCommand)
    .command(buildCommand)
    .command(checkCommand)
    .command(hooksCommand)
    .command(watchCommand)
    .command(doctorCommand)
    .command(statsCommand)
    .command(packCommand)
    .command(importCommand)
    .command(ejectCommand)
    .command(knowledgeCommand)
    .command(sddCommand)
    .command(annotateCommand)
    .command(upgradeCommand)
    .command(mcpCommand)
    .command(skillCommand)
    .command(ruleCommand)
    .command(cmdCommand)
    .command(configCommand)
    .completion('completion', 'Generate shell completion script (bash/zsh)')
    .strict()

  await cli.parseAsync()
  await checkForUpdates()
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err)
  logger.error(message)
  process.exit(1)
})
