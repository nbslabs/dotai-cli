import type { CommandModule } from 'yargs'
import { basename } from 'path'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { writeConfig } from '../core/config'
import { applyPreset, exportPack } from '../core/presets'
import { compileProject } from '../core/compiler'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { withProject, type GlobalFlags } from '../utils/command'

interface PackArgs extends GlobalFlags {}

export const packCommand: CommandModule<{}, PackArgs> = {
  command: 'pack <subcommand>',
  describe: 'Manage shareable preset packs (`extends`) and export your .ai/ setup',
  builder: (yargs) =>
    yargs
      .command(
        'add <source>',
        'Add a preset pack to .dotai.json `extends` and apply it (local path or github:owner/repo[/path][@ref])',
        (y) =>
          y
            .positional('source', {
              type: 'string',
              description: 'Local path or github:owner/repo[/subpath][@ref]',
              demandOption: true,
            })
            .option('force', {
              alias: 'f',
              type: 'boolean',
              description: 'Overwrite existing local files with preset files',
            })
            .option('dry-run', {
              type: 'boolean',
              description: 'Preview changes without writing',
            }),
        withProject<any>('Pack add', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
          const source = argv.source as string
          const force = Boolean(argv.force)
          const dryRun = Boolean(argv['dry-run'])

          logger.title(`dotai pack add — ${source}`)
          logger.newline()

          const res = await applyPreset(source, projectRoot, aiPath, {
            force,
            dryRun,
            tools: config.tools,
          })

          if (!dryRun) {
            config.extends = config.extends || []
            if (!config.extends.includes(source)) {
              config.extends.push(source)
              await writeConfig(projectRoot, config)
            }
            await compileProject(aiPath, config.tools)
            const plan = planLinks(projectRoot, config)
            await applyLinkPlan(plan, { force: false, mode: config.linkMode || 'auto' })
          }

          if (argv.json) {
            console.log(JSON.stringify(res, null, 2))
            return
          }

          for (const f of res.created) {
            logger.success(`${dryRun ? '[DRY RUN] ' : ''}${aiDir}/${f}`)
          }
          for (const s of res.mergedMcpServers) {
            logger.success(`${dryRun ? '[DRY RUN] ' : ''}Merged MCP server '${s}'`)
          }
          if (res.skipped.length > 0) {
            logger.dim(`${res.skipped.length} file(s) skipped (local overrides preserved)`)
          }
          logger.newline()
          logger.success(`Applied preset (${res.created.length} file(s) added)`)
        })
      )
      .command(
        'sync',
        'Pull and apply all presets configured in .dotai.json `extends`',
        (y) =>
          y
            .option('force', { alias: 'f', type: 'boolean', description: 'Overwrite local overrides' })
            .option('dry-run', { type: 'boolean', description: 'Preview only' }),
        withProject<any>('Pack sync', async ({ projectRoot, config, aiPath }, argv) => {
          const specs = config.extends || []
          if (specs.length === 0) {
            logger.dim('No presets configured in .dotai.json `extends`.')
            logger.dim('Add one with: dotai pack add <path-or-github:owner/repo>')
            return
          }

          const force = Boolean(argv.force)
          const dryRun = Boolean(argv['dry-run'])

          logger.title('dotai pack sync')
          logger.newline()

          const results = []
          for (const spec of specs) {
            const res = await applyPreset(spec, projectRoot, aiPath, {
              force,
              dryRun,
              tools: config.tools,
            })
            results.push(res)
            logger.success(
              `${pc.bold(spec)} — ${res.created.length} added, ${res.skipped.length} local kept`
            )
          }

          if (!dryRun) {
            await compileProject(aiPath, config.tools)
            const plan = planLinks(projectRoot, config)
            await applyLinkPlan(plan, { force: false, mode: config.linkMode || 'auto' })
          }

          if (argv.json) {
            console.log(JSON.stringify(results, null, 2))
          }
        })
      )
      .command(
        'export [dir]',
        'Package your .ai/ rules, skills, commands, and MCP config into a shareable preset pack',
        (y) =>
          y
            .positional('dir', {
              type: 'string',
              default: './dotai-pack',
              description: 'Output directory for the exported pack',
            })
            .option('name', { type: 'string', description: 'Pack name' })
            .option('description', { alias: 'd', type: 'string', description: 'Pack description' }),
        withProject<any>('Pack export', async ({ projectRoot, aiPath }, argv) => {
          const outDir = argv.dir as string
          const res = await exportPack(aiPath, outDir, {
            name: argv.name || `${basename(projectRoot)}-dotai-pack`,
            description: argv.description,
          })

          if (argv.json) {
            console.log(JSON.stringify(res, null, 2))
            return
          }

          logger.title('dotai pack export')
          logger.newline()
          logger.success(`Exported pack to ${res.outputDir}`)
          logger.info(`Included: ${res.copiedDirs.join(', ') || 'none'}`)
          if (res.mcpCount > 0) logger.info(`MCP servers bundled: ${res.mcpCount}`)
          logger.newline()
          logger.dim('Publish this directory to GitHub and consume it via:')
          logger.dim('  dotai pack add github:your-org/your-pack')
        })
      )
      .demandCommand(1, 'Specify a subcommand: add | sync | export')
      .strict(),

  handler: async () => {},
}
