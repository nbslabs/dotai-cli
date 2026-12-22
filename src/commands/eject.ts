import type { CommandModule } from 'yargs'
import { join, dirname } from 'path'
import { rm, cp, copyFile, lstat, readFile, writeFile } from 'fs/promises'
import { extname } from 'path'
import { logger } from '../utils/logger'
import { getConfigPath } from '../core/config'
import { planLinks } from '../core/link-planner'
import { MANAGED_COPY_HEADER_RE, isManagedCopyFile } from '../core/symlink'
import { pathExists, ensureDir, isSymbolicLink, isSameFile } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'

interface EjectArgs extends GlobalFlags {
  yes?: boolean
  'dry-run'?: boolean
  'remove-ai'?: boolean
}

export const ejectCommand: CommandModule<{}, EjectArgs> = {
  command: 'eject',
  describe: 'Replace all dotai links with standalone real copies and remove .dotai.json (no lock-in)',
  builder: (yargs) =>
    yargs
      .option('yes', {
        alias: 'y',
        type: 'boolean',
        description: 'Skip confirmation prompt',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would be ejected without modifying files',
      })
      .option('remove-ai', {
        type: 'boolean',
        default: false,
        description: 'Also delete the .ai/ source directory after materializing copies',
      }),

  handler: withProject<EjectArgs>('Eject', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const dryRun = Boolean(argv['dry-run'])
    const removeAi = Boolean(argv['remove-ai'])

    logger.title('dotai eject')
    logger.newline()

    if (!dryRun && !argv.yes) {
      const { promptConfirm } = await import('../utils/prompt')
      const msg = removeAi
        ? `Materialize all links into standalone files, remove .dotai.json, and DELETE ${aiDir}/?`
        : `Materialize all links into standalone files and remove .dotai.json? (${aiDir}/ will be kept)`
      if (!(await promptConfirm(msg, false))) {
        logger.dim('Aborted.')
        return
      }
    }

    const plan = planLinks(projectRoot, config)
    const materialized: string[] = []

    for (const link of plan) {
      if (!(await pathExists(link.source))) continue

      const targetExists = await pathExists(link.target)
      const isLink = await isSymbolicLink(link.target)
      const isHard = !isLink && targetExists ? await isSameFile(link.target, link.source) : false
      const isManagedCopy = !isLink && !isHard && targetExists ? await isManagedCopyFile(link.target) : false

      if (!isLink && !isHard && !isManagedCopy) continue

      if (dryRun) {
        logger.info(`[DRY RUN] Would materialize ${link.relTarget} from ${link.relSource}`)
        materialized.push(link.relTarget)
        continue
      }

      const sourceStat = await lstat(link.source)
      await rm(link.target, { recursive: true, force: true })
      await ensureDir(dirname(link.target))

      if (sourceStat.isDirectory()) {
        await cp(link.source, link.target, { recursive: true, force: true })
      } else if (extname(link.source).toLowerCase() === '.md') {
        const raw = await readFile(link.source, 'utf-8')
        await writeFile(link.target, raw.replace(MANAGED_COPY_HEADER_RE, ''), 'utf-8')
      } else {
        await copyFile(link.source, link.target)
      }

      logger.success(`Materialized ${link.relTarget}`)
      materialized.push(link.relTarget)
    }

    const configPath = getConfigPath(projectRoot)
    if (dryRun) {
      logger.info('[DRY RUN] Would remove .dotai.json')
      if (removeAi) logger.info(`[DRY RUN] Would delete ${aiDir}/`)
    } else {
      await rm(configPath, { force: true })
      logger.success('Removed .dotai.json')
      if (removeAi && (await pathExists(aiPath))) {
        await rm(aiPath, { recursive: true, force: true })
        logger.success(`Removed ${aiDir}/`)
      }
    }

    if (argv.json) {
      console.log(JSON.stringify({ dryRun, materialized, removedConfig: !dryRun, removedAi: removeAi && !dryRun }, null, 2))
      return
    }

    logger.newline()
    logger.success(
      dryRun
        ? `[DRY RUN] Would eject ${materialized.length} target(s).`
        : `Ejected cleanly — ${materialized.length} standalone copy(s) created.`
    )
  }),
}
