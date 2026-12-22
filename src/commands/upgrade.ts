import type { CommandModule } from 'yargs'
import { join, dirname, basename } from 'path'
import { unlink, rmdir, readdir } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { writeConfig, getKnowledgeConfig, getSddConfig, getAnnotateConfig } from '../core/config'
import {
  getScaffoldTemplateFiles,
  getKnowledgeInitFiles,
  getTemplateContent,
} from '../core/scaffold'
import { getSddTemplateEntries } from '../core/sdd-scaffold'
import { getAnnotateTemplateEntries } from '../annotate/project'
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  recordManifestEntry,
  isUnmodifiedByUser,
} from '../core/manifest'
import { pathExists, readTextFile, writeTextFile, ensureDir } from '../utils/fs'
import { withProject, type GlobalFlags } from '../utils/command'
import { VERSION } from '../version'

const AUTO_UPDATE_FILES = new Set(['DOTAI.md'])

interface UpgradeArgs extends GlobalFlags {
  'dry-run'?: boolean
  force?: boolean
}

export const upgradeCommand: CommandModule<{}, UpgradeArgs> = {
  command: 'upgrade',
  describe: 'Update .ai/ scaffold files to the latest dotai templates',
  builder: (yargs) =>
    yargs
      .option('dry-run', {
        type: 'boolean',
        description: 'Preview changes without modifying any files',
      })
      .option('force', {
        type: 'boolean',
        description: 'Overwrite ALL files with latest templates (destructive)',
      }),

  handler: withProject<UpgradeArgs>('Upgrade', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    if (!(await pathExists(aiPath))) {
      logger.error(`${aiDir}/ directory not found. Run \`dotai init\` first.`)
      process.exit(1)
    }

    const dryRun = Boolean(argv['dry-run'])
    const force = Boolean(argv.force)
    const prevVersion = config.scaffoldVersion || '0.0.0'

    logger.title(`dotai upgrade — v${VERSION}`)
    logger.newline()

    if (prevVersion === '0.0.0') {
      logger.dim('Scaffold version: not tracked (pre-upgrade project)')
    } else {
      logger.dim(`Scaffold version: ${prevVersion} → ${VERSION}`)
    }

    if (dryRun) {
      logger.info('[DRY RUN] No files will be modified.')
    }
    logger.newline()

    const vars = {
      projectName: basename(projectRoot),
      projectDescription: '',
      projectRoot,
    }

    // Collect all active templates: core scaffold + knowledge (if enabled) + SDD (if enabled)
    const desired = new Map<string, string>()

    for (const file of getScaffoldTemplateFiles(config.tools)) {
      desired.set(file.relPath, getTemplateContent(file.templateName, vars))
    }

    if (getKnowledgeConfig(config).enabled) {
      for (const file of getKnowledgeInitFiles(config.tools)) {
        desired.set(file.relPath, getTemplateContent(file.templateName, vars))
      }
    }

    if (getSddConfig(config).enabled) {
      for (const entry of getSddTemplateEntries(config.tools)) {
        desired.set(entry.relPath, entry.content)
      }
    }

    if (getAnnotateConfig(config).enabled) {
      for (const entry of getAnnotateTemplateEntries()) {
        desired.set(entry.relPath, entry.content)
      }
    }

    const existingManifest = await readManifest(aiPath)
    const nextManifest = existingManifest
      ? { version: VERSION, files: { ...existingManifest.files } }
      : createEmptyManifest()

    const results: {
      status: 'new' | 'current' | 'auto-update' | 'review' | 'force-update' | 'stale-removed' | 'stale-kept'
      relPath: string
    }[] = []

    for (const [relPath, latestContent] of desired) {
      const filePath = join(aiPath, relPath)

      if (!(await pathExists(filePath))) {
        results.push({ status: 'new', relPath })
        if (!dryRun) {
          await ensureDir(dirname(filePath))
          await writeTextFile(filePath, latestContent)
          recordManifestEntry(nextManifest, relPath, latestContent)
        }
        continue
      }

      const currentContent = await readTextFile(filePath)
      if (currentContent.trim() === latestContent.trim()) {
        results.push({ status: 'current', relPath })
        if (!dryRun) {
          recordManifestEntry(nextManifest, relPath, latestContent)
        }
        continue
      }

      if (force) {
        results.push({ status: 'force-update', relPath })
        if (!dryRun) {
          await writeTextFile(filePath, latestContent)
          recordManifestEntry(nextManifest, relPath, latestContent)
        }
        continue
      }

      // Auto-update reference docs OR files whose on-disk hash still matches the manifest (never customized by user)
      const untouched =
        AUTO_UPDATE_FILES.has(relPath) ||
        (await isUnmodifiedByUser(filePath, relPath, existingManifest))

      if (untouched) {
        results.push({ status: 'auto-update', relPath })
        if (!dryRun) {
          await writeTextFile(filePath, latestContent)
          recordManifestEntry(nextManifest, relPath, latestContent)
        }
        continue
      }

      // User-modified file — save latest template to _upgrade/ for manual review
      results.push({ status: 'review', relPath })
      if (!dryRun) {
        const upgradePath = join(aiPath, '_upgrade', relPath)
        await ensureDir(dirname(upgradePath))
        await writeTextFile(upgradePath, latestContent)
      }
    }

    // Stale detection via manifest: files recorded in previous manifest that are no longer part of templates
    if (existingManifest) {
      for (const prevRel of Object.keys(existingManifest.files)) {
        if (desired.has(prevRel)) continue
        const fullPath = join(aiPath, prevRel)
        if (!(await pathExists(fullPath))) {
          delete nextManifest.files[prevRel]
          continue
        }

        const unmodified = await isUnmodifiedByUser(fullPath, prevRel, existingManifest)
        if (unmodified || force) {
          results.push({ status: 'stale-removed', relPath: prevRel })
          if (!dryRun) {
            await unlink(fullPath)
            delete nextManifest.files[prevRel]
            try {
              const parentDir = dirname(fullPath)
              const remaining = await readdir(parentDir)
              if (remaining.length === 0) await rmdir(parentDir)
            } catch {
              // Ignore
            }
          }
        } else {
          results.push({ status: 'stale-kept', relPath: prevRel })
        }
      }
    }

    if (argv.json) {
      if (!dryRun) {
        await writeManifest(aiPath, nextManifest)
        config.scaffoldVersion = VERSION
        config.version = VERSION
        await writeConfig(projectRoot, config)
      }
      console.log(JSON.stringify({ version: VERSION, dryRun, results }, null, 2))
      return
    }

    const counts = {
      new: 0,
      current: 0,
      'auto-update': 0,
      review: 0,
      'force-update': 0,
      'stale-removed': 0,
      'stale-kept': 0,
    }

    for (const r of results) {
      counts[r.status]++
      switch (r.status) {
        case 'new':
          logger.plain(`  ${pc.green('+')} ${pc.green(r.relPath)}  ${pc.dim('— created')}`)
          break
        case 'current':
          break
        case 'auto-update':
          logger.plain(`  ${pc.cyan('↑')} ${pc.cyan(r.relPath)}  ${pc.dim('— auto-updated')}`)
          break
        case 'review':
          logger.plain(`  ${pc.yellow('!')} ${pc.yellow(r.relPath)}  ${pc.dim(`— latest saved to ${aiDir}/_upgrade/${r.relPath}`)}`)
          break
        case 'force-update':
          logger.plain(`  ${pc.red('⇑')} ${pc.red(r.relPath)}  ${pc.dim('— overwritten (--force)')}`)
          break
        case 'stale-removed':
          logger.plain(`  ${pc.red('−')} ${pc.red(r.relPath)}  ${pc.dim('— removed (obsolete)')}`)
          break
        case 'stale-kept':
          logger.plain(`  ${pc.yellow('?')} ${pc.yellow(r.relPath)}  ${pc.dim('— obsolete template, kept because you modified it')}`)
          break
      }
    }

    logger.newline()

    if (counts.current > 0) logger.dim(`${counts.current} file(s) already up to date`)
    if (counts.new > 0) logger.success(`${counts.new} file(s) created`)
    if (counts['auto-update'] > 0) logger.success(`${counts['auto-update']} file(s) auto-updated`)
    if (counts['force-update'] > 0) logger.warn(`${counts['force-update']} file(s) overwritten (--force)`)
    if (counts['stale-removed'] > 0) logger.success(`${counts['stale-removed']} stale file(s) removed`)
    if (counts.review > 0) {
      logger.warn(`${counts.review} file(s) need manual review`)
      logger.newline()
      logger.info(`Review files saved to: ${aiDir}/_upgrade/`)
      logger.dim(`Compare with: diff ${aiDir}/<file> ${aiDir}/_upgrade/<file>`)
    }

    const totalChanges =
      counts.new + counts['auto-update'] + counts.review + counts['force-update'] + counts['stale-removed']
    if (totalChanges === 0) {
      logger.success('All scaffold files are up to date!')
    }

    if (!dryRun) {
      await writeManifest(aiPath, nextManifest)
      config.scaffoldVersion = VERSION
      config.version = VERSION
      await writeConfig(projectRoot, config)
      logger.newline()
      logger.dim(`scaffoldVersion updated to ${VERSION}`)
    }
  }),
}
