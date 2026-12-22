import type { CommandModule } from 'yargs'
import { basename, join, resolve } from 'path'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { promptCheckbox, promptInput, promptConfirm } from '../utils/prompt'
import { readConfig, writeConfig, createDefaultConfig, markToolLinked, getGlobalRoot } from '../core/config'
import { getToolChoices, getGitignoreEntries, getAllToolIds, isKnownToolId } from '../core/registry'
import { scaffoldAiDir, updateGitignore, collectExistingInstructions } from '../core/scaffold'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import { detectProjectStack, renderDetectedAiMd } from '../core/detect'
import { applyPreset } from '../core/presets'
import { compileProject } from '../core/compiler'
import { enableAnnotateInProject } from '../annotate/project'
import { installExtension } from '../annotate/extension'
import { getAnnotateHome } from '../annotate/paths'
import type { LinkMode } from '../core/symlink'
import { pathExists, readTextFile, writeTextFile, ensureDir } from '../utils/fs'
import { applyGlobalFlags, type GlobalFlags } from '../utils/command'
import { VERSION } from '../version'

interface InitArgs extends GlobalFlags {
  yes?: boolean
  tools?: string
  dir?: string
  link?: boolean
  mode?: LinkMode
  detect?: boolean
  annotate?: boolean
  package?: string
  'dry-run'?: boolean
}

function formatStrategyBadge(strategy?: string): string {
  if (!strategy || strategy === 'symlink' || strategy === 'junction') return ''
  return pc.dim(` (${strategy})`)
}

export const initCommand: CommandModule<{}, InitArgs> = {
  command: 'init',
  describe: 'Initialize .ai/ directory and create .dotai.json (supports --detect, --global, --package)',
  builder: (yargs) =>
    yargs
      .option('yes', {
        alias: 'y',
        type: 'boolean',
        description: 'Skip all prompts, use defaults',
      })
      .option('tools', {
        type: 'string',
        description: 'Comma-separated tools (core: claude,gemini,copilot,antigravity; optional: codex,cursor,windsurf,kiro,opencode,zed,cline)',
      })
      .option('dir', {
        type: 'string',
        description: 'Custom AI dir name (default: .ai)',
        default: '.ai',
      })
      .option('link', {
        type: 'boolean',
        default: true,
        description: 'Create links after scaffolding (use --no-link to skip)',
      })
      .option('mode', {
        type: 'string',
        choices: ['auto', 'symlink', 'copy'] as const,
        default: 'auto' as const,
        description: 'Link strategy: auto (symlink with Windows fallback), symlink, or copy',
      })
      .option('detect', {
        type: 'boolean',
        description: 'Auto-detect project tech stack, scripts, and .gitignore to pre-fill AI.md and .aiignore',
      })
      .option('annotate', {
        type: 'boolean',
        description: 'Enable UI Annotate (browser-to-agent visual UI editing)',
      })
      .option('package', {
        type: 'string',
        description: 'Initialize a nested monorepo package (e.g. apps/web) and register it in root .dotai.json',
      })
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would be created without writing anything',
      }),

  handler: async (argv) => {
    try {
      const baseRoot = applyGlobalFlags(argv)
      const isGlobal = Boolean(argv.global)
      const pkgRel = argv.package ? argv.package.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : undefined
      const projectRoot = isGlobal
        ? getGlobalRoot()
        : pkgRel
          ? resolve(baseRoot, pkgRel)
          : baseRoot

      const dryRun = Boolean(argv['dry-run'])
      const shouldLink = argv.link !== false
      const useDefaults = Boolean(argv.yes)
      const explicitTools = argv.tools

      if (!dryRun && pkgRel) {
        await ensureDir(projectRoot)
      }

      logger.title(
        isGlobal
          ? `dotai v${VERSION} (global ~/.ai)`
          : pkgRel
            ? `dotai v${VERSION} (package: ${pkgRel})`
            : `dotai v${VERSION}`
      )
      logger.newline()

      const existingConfig = await readConfig(projectRoot)

      // ── Bootstrap from existing .dotai.json ──
      if (existingConfig && !explicitTools) {
        const aiDir = existingConfig.aiDir || '.ai'
        const aiPath = join(projectRoot, aiDir)
        const selectedTools = existingConfig.tools
        const mode = argv.mode && argv.mode !== 'auto' ? argv.mode : existingConfig.linkMode || 'auto'

        logger.info(`Found .dotai.json — restoring project for ${selectedTools.length} tool(s)`)
        logger.newline()

        if (selectedTools.length === 0) {
          logger.warn('No tools configured in .dotai.json.')
          return
        }

        if (dryRun) {
          logger.info('[DRY RUN] Preview only — no files will be written:')
          logger.newline()
        }

        logger.plain('Scaffolding missing .ai/ files...')
        await scaffoldAiDir(projectRoot, {
          projectName: basename(projectRoot),
          projectDescription: '',
          aiDir,
          tools: selectedTools,
          dryRun,
        })

        // Apply any configured presets in `extends`
        if (existingConfig.extends && existingConfig.extends.length > 0) {
          for (const spec of existingConfig.extends) {
            await applyPreset(spec, projectRoot, aiPath, { dryRun, tools: selectedTools })
            logger.success(`${dryRun ? '[DRY RUN] ' : ''}Applied preset ${spec}`)
          }
        }

        if (!dryRun && existingConfig.annotate?.enabled) {
          await enableAnnotateInProject(projectRoot, existingConfig)
          await installExtension(getAnnotateHome())
        }

        if (!dryRun) {
          await compileProject(aiPath, selectedTools)
        }

        let linkErrors = 0
        if (shouldLink) {
          logger.newline()
          logger.plain('Linking tools...')

          const config = { ...existingConfig, linkMode: mode }
          const plan = planLinks(projectRoot, config, selectedTools)
          const applied = await applyLinkPlan(plan, { force: false, dryRun, mode })

          const toolOk = new Map<string, boolean>()
          const toolFailed = new Map<string, boolean>()

          for (const { link, result } of applied) {
            const badge = formatStrategyBadge(result.strategy)
            switch (result.status) {
              case 'created':
              case 'backed-up-and-created':
                logger.success(`${link.relTarget} → ${link.relSource}${badge}`)
                for (const o of link.owners) toolOk.set(o, true)
                break
              case 'already-linked':
                logger.dim(`${link.relTarget} (already linked${result.strategy ? `, ${result.strategy}` : ''})`)
                for (const o of link.owners) toolOk.set(o, true)
                break
              case 'dry-run':
                logger.info(`[DRY RUN] Would link ${link.relTarget} → ${link.relSource}`)
                break
              case 'skipped':
                logger.warn(`${link.relTarget}: ${result.message}`)
                if (link.required) for (const o of link.owners) toolFailed.set(o, true)
                break
              case 'error':
                logger.error(`${link.relTarget}: ${result.message}`, 'windows-symlinks')
                linkErrors++
                for (const o of link.owners) toolFailed.set(o, true)
                break
            }
          }

          if (!dryRun) {
            for (const toolId of selectedTools) {
              if (toolOk.get(toolId) && !toolFailed.get(toolId)) {
                markToolLinked(config, toolId)
              }
            }
            await writeConfig(projectRoot, config)
          }
        }

        if (!dryRun && !isGlobal && existingConfig.gitignore !== false) {
          const gitignoreEntries = getGitignoreEntries(selectedTools, existingConfig.customTools)
          if (gitignoreEntries.length > 0) {
            const count = await updateGitignore(projectRoot, gitignoreEntries)
            if (count > 0) {
              logger.newline()
              logger.success(`Updated .gitignore (+${count} entries)`)
            }
          }
        }

        logger.newline()
        if (linkErrors > 0) {
          logger.warn(`Restore completed with ${linkErrors} link error(s). Run \`dotai doctor\` for details.`)
          process.exit(1)
        } else if (dryRun) {
          logger.success('[DRY RUN] No changes were made.')
        } else {
          logger.success('Done! Project restored from .dotai.json — all tools linked.')
        }
        return
      }

      // ── Fresh init or reinit with --tools ──
      const aiDir = argv.dir || '.ai'
      const aiPath = join(projectRoot, aiDir)
      const mode: LinkMode = argv.mode || 'auto'

      logger.info(`Initializing AI config in ${projectRoot}`)
      logger.newline()

      if (existingConfig && explicitTools && !useDefaults) {
        const proceed = await promptConfirm('Project already initialized. Reinitialize with new tools?', false)
        if (!proceed) {
          logger.dim('Aborted.')
          return
        }
      }

      let selectedTools: string[]
      if (explicitTools) {
        selectedTools = explicitTools.split(',').map((t) => t.trim()).filter(Boolean)
        for (const id of selectedTools) {
          if (!isKnownToolId(id, existingConfig?.customTools)) {
            logger.error(`Unknown tool: ${id}. Run \`dotai list --all\` to see available tools.`)
            process.exit(1)
          }
        }
      } else if (useDefaults) {
        selectedTools = getAllToolIds()
      } else {
        selectedTools = await promptCheckbox('Select AI tools to configure:', getToolChoices())
      }

      if (selectedTools.length === 0) {
        logger.warn('No tools selected. Aborting.')
        return
      }

      let projectName: string
      let projectDescription: string

      if (useDefaults) {
        projectName = basename(projectRoot)
        projectDescription = ''
      } else {
        projectName = await promptInput('Project name:', basename(projectRoot))
        projectDescription = await promptInput('Brief description:', '')
      }

      if (dryRun) {
        logger.info('[DRY RUN] Preview only — no files will be written:')
        logger.newline()
      }

      const existingContent = await collectExistingInstructions(projectRoot)

      logger.plain(`Creating ${aiDir}/ structure...`)
      await scaffoldAiDir(projectRoot, {
        projectName,
        projectDescription,
        aiDir,
        tools: selectedTools,
        existingContent: existingContent || undefined,
        dryRun,
      })

      // Stack auto-detection (`--detect`)
      if (argv.detect && !dryRun) {
        const stack = await detectProjectStack(projectRoot)
        const aiMdPath = join(aiPath, 'AI.md')
        if (await pathExists(aiMdPath)) {
          const baseAiMd = await readTextFile(aiMdPath)
          const enriched = renderDetectedAiMd(baseAiMd, stack)
          if (enriched !== baseAiMd) {
            await writeTextFile(aiMdPath, enriched)
            logger.success(
              `Auto-detected stack (${[...stack.languages, ...stack.frameworks.slice(0, 3)].join(', ') || 'basic'}) → pre-filled ${aiDir}/AI.md`
            )
          }
        }

        if (stack.extraIgnorePatterns.length > 0) {
          const ignorePath = join(aiPath, 'ignore', '.aiignore')
          if (await pathExists(ignorePath)) {
            const current = await readTextFile(ignorePath)
            const existingLines = new Set(current.split('\n').map((l) => l.trim()))
            const additions = stack.extraIgnorePatterns.filter((p) => !existingLines.has(p))
            if (additions.length > 0) {
              await writeTextFile(
                ignorePath,
                `${current.trimEnd()}\n\n# Imported from .gitignore\n${additions.join('\n')}\n`
              )
              logger.success(`Enriched ${aiDir}/ignore/.aiignore (+${additions.length} patterns from .gitignore)`)
            }
          }
        }
      }

      const config = createDefaultConfig(selectedTools, aiDir, mode)
      config.scaffoldVersion = VERSION
      if (isGlobal) {
        config.global = true
        config.gitignore = false
      }
      if (existingConfig?.customTools) {
        config.customTools = existingConfig.customTools
      }

      if (dryRun) {
        logger.info('[DRY RUN] Would create .dotai.json')
      } else {
        await writeConfig(projectRoot, config)
        logger.success('.dotai.json')
      }

      // Register monorepo package in root .dotai.json if present
      if (pkgRel && !dryRun) {
        const rootConfig = await readConfig(baseRoot)
        if (rootConfig) {
          rootConfig.packages = rootConfig.packages || []
          if (!rootConfig.packages.includes(pkgRel)) {
            rootConfig.packages.push(pkgRel)
            rootConfig.packages.sort()
            await writeConfig(baseRoot, rootConfig)
            logger.success(`Registered package '${pkgRel}' in root .dotai.json`)
          }
        }
      }

      let linkErrors = 0
      if (shouldLink) {
        logger.newline()
        logger.plain('Linking tools...')

        const plan = planLinks(projectRoot, config, selectedTools)
        const applied = await applyLinkPlan(plan, { force: false, dryRun, mode })

        const toolOk = new Map<string, boolean>()
        const toolFailed = new Map<string, boolean>()

        for (const { link, result } of applied) {
          const badge = formatStrategyBadge(result.strategy)
          switch (result.status) {
            case 'created':
            case 'backed-up-and-created':
              logger.success(`${link.relTarget} → ${link.relSource}${badge}`)
              for (const o of link.owners) toolOk.set(o, true)
              break
            case 'already-linked':
              logger.dim(`${link.relTarget} (already linked${result.strategy ? `, ${result.strategy}` : ''})`)
              for (const o of link.owners) toolOk.set(o, true)
              break
            case 'dry-run':
              logger.info(`[DRY RUN] Would link ${link.relTarget} → ${link.relSource}`)
              break
            case 'skipped':
              logger.warn(`${link.relTarget}: ${result.message}`)
              if (link.required) for (const o of link.owners) toolFailed.set(o, true)
              break
            case 'error':
              logger.error(`${link.relTarget}: ${result.message}`, 'windows-symlinks')
              linkErrors++
              for (const o of link.owners) toolFailed.set(o, true)
              break
          }
        }

        if (!dryRun) {
          for (const toolId of selectedTools) {
            if (toolOk.get(toolId) && !toolFailed.get(toolId)) {
              markToolLinked(config, toolId)
            }
          }
          await writeConfig(projectRoot, config)
        }
      }

      if (!dryRun && !isGlobal) {
        const gitignoreEntries = getGitignoreEntries(selectedTools, config.customTools)
        if (gitignoreEntries.length > 0) {
          let shouldUpdate = useDefaults
          if (!useDefaults) {
            shouldUpdate = await promptConfirm(
              `Add ${gitignoreEntries.length} entries to .gitignore?`,
              true
            )
          }

          config.gitignore = shouldUpdate
          await writeConfig(projectRoot, config)

          if (shouldUpdate) {
            const count = await updateGitignore(projectRoot, gitignoreEntries)
            if (count > 0) {
              logger.newline()
              logger.success(`Updated .gitignore (+${count} entries)`)
            }
          }
        }
      }

      let enableAnnotate = Boolean(argv.annotate)
      if (!useDefaults && argv.annotate === undefined && !isGlobal && !dryRun) {
        enableAnnotate = await promptConfirm(
          'Enable UI Annotate for visual browser-to-agent UI edits?',
          false
        )
      }

      if (enableAnnotate && !dryRun) {
        await enableAnnotateInProject(projectRoot, config)
        const ext = await installExtension(getAnnotateHome())
        logger.success('Enabled UI Annotate (.ai/skills/ui-annotate/ + /ui-annotate)')
        if (ext.changed) {
          logger.dim(`  Load unpacked in chrome://extensions: ${ext.dir}`)
        }
      }

      logger.newline()
      if (linkErrors > 0) {
        logger.warn(`Initialized with ${linkErrors} link error(s). Run \`dotai doctor\` for details.`)
        process.exit(1)
      } else if (dryRun) {
        logger.success('[DRY RUN] No changes were made.')
      } else {
        logger.success(`Done! Edit ${aiDir}/ files — all tools stay in sync automatically.`)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(`Init failed: ${message}`)
      process.exit(1)
    }
  },
}
