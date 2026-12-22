import type { CommandModule } from 'yargs'
import { join, basename } from 'path'
import { rm, readdir } from 'fs/promises'
import { logger } from '../utils/logger'
import { readConfig, writeConfig, findProjectRoot, getKnowledgeConfig } from '../core/config'
import { pathExists, ensureDir, writeTextFile, readTextFile, normalizeRelPath } from '../utils/fs'
import { KnowledgeMcpServer } from '../core/knowledge/mcp'
import {
  getKnowledgeSkeletonFiles,
  getKnowledgeInitFiles,
  getTemplateContent,
} from '../core/scaffold'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  recordManifestEntry,
} from '../core/manifest'
import { withProject, applyGlobalFlags, type GlobalFlags } from '../utils/command'
import { VERSION } from '../version'

interface KnowledgeArgs extends GlobalFlags {}

function getKnowledgePath(projectRoot: string, aiDir: string): string {
  return join(projectRoot, aiDir, 'knowledge')
}

export const knowledgeCommand: CommandModule<{}, KnowledgeArgs> = {
  command: 'knowledge <subcommand>',
  describe: 'Manage persistent codebase knowledge base',
  builder: (yargs) =>
    yargs
      // ─── knowledge init ─────────────────────────────────────
      .command(
        'init',
        'Initialize knowledge base with directory structure, AI skills, and /learn commands',
        (y) =>
          y.option('force', {
            type: 'boolean',
            description: 'Re-write skill and command files (preserves existing knowledge data unless missing)',
          }),
        withProject<any>('Knowledge init', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
          const knowledgePath = getKnowledgePath(projectRoot, aiDir)
          const force = Boolean(argv.force)
          const vars = {
            projectName: basename(projectRoot),
            projectDescription: '',
            projectRoot,
          }

          logger.title(`dotai knowledge init — v${VERSION}`)
          logger.newline()

          // 1. Create knowledge directory structure
          await ensureDir(join(knowledgePath, 'modules'))
          await ensureDir(join(knowledgePath, 'decisions'))
          logger.success(`${aiDir}/knowledge/`)
          logger.success(`${aiDir}/knowledge/modules/`)

          const manifest = (await readManifest(aiPath)) ?? createEmptyManifest()

          // 2. Write skeleton files (single source of truth; preserve user data unless --force)
          for (const file of getKnowledgeSkeletonFiles()) {
            const filePath = join(aiPath, file.relPath)
            const display = normalizeRelPath(projectRoot, filePath)
            if (force || !(await pathExists(filePath))) {
              const content = getTemplateContent(file.templateName, vars)
              await writeTextFile(filePath, content)
              recordManifestEntry(manifest, file.relPath, content)
              logger.success(display)
            } else {
              logger.dim(`  skip ${display} (exists)`)
            }
          }

          // 3. Create knowledge-scan skill and /learn commands for each enabled tool
          logger.newline()
          logger.info('Installing knowledge-scan skill and /learn commands:')
          for (const file of getKnowledgeInitFiles(config.tools)) {
            const filePath = join(aiPath, file.relPath)
            const display = normalizeRelPath(projectRoot, filePath)
            const content = getTemplateContent(file.templateName, vars)

            if (!(await pathExists(filePath))) {
              await writeTextFile(filePath, content)
              recordManifestEntry(manifest, file.relPath, content)
              logger.success(`  ${display}`)
            } else if (force) {
              await writeTextFile(filePath, content)
              recordManifestEntry(manifest, file.relPath, content)
              logger.success(`  ${display} (overwritten)`)
            } else {
              // If an older /learn exists and differs, ask before overwriting in interactive TTY
              const existing = await readTextFile(filePath)
              if (existing.trim() === content.trim()) {
                logger.dim(`  skip ${display} (up to date)`)
              } else if (process.stdout.isTTY && !argv.quiet && !argv.json) {
                const { promptConfirm } = await import('../utils/prompt')
                const overwrite = await promptConfirm(
                  `${display} already exists with different content. Overwrite with deep-scan /learn?`,
                  true
                )
                if (overwrite) {
                  await writeTextFile(filePath, content)
                  recordManifestEntry(manifest, file.relPath, content)
                  logger.success(`  ${display} (updated)`)
                } else {
                  logger.dim(`  skip ${display} (kept existing)`)
                }
              } else {
                logger.dim(`  skip ${display} (exists; pass --force to overwrite)`)
              }
            }
          }

          await writeManifest(aiPath, manifest)

          // 4. Update config
          const knowledgeConfig = getKnowledgeConfig(config)
          config.knowledge = { ...knowledgeConfig, enabled: true }
          await writeConfig(projectRoot, config)

          // 5. Refresh links via LinkPlanner
          logger.newline()
          logger.info('Refreshing links...')
          const plan = planLinks(projectRoot, config)
          await applyLinkPlan(plan, {
            force: false,
            mode: config.linkMode || 'auto',
            sourcesFilter: ['knowledge', 'skills', 'commands', 'commands-gemini', 'workflows', 'prompts'],
          })

          logger.newline()
          logger.success('Knowledge base initialized')
          logger.newline()
          logger.info('Next step: Ask your AI agent to populate the knowledge base:')
          logger.plain('  /learn         — deep codebase scan')
          logger.plain('  /remember ...  — persist a single discovery')
        })
      )

      // ─── knowledge serve ────────────────────────────────────
      .command(
        'serve',
        'Start MCP server for agent tool access',
        (y) =>
          y
            .option('stdio', { type: 'boolean', description: 'Use stdio transport (default)', default: true })
            .option('port', { type: 'number', description: 'HTTP SSE port (not yet implemented)' })
            .option('project', {
              type: 'string',
              description: 'Explicit project root path (for IDE-spawned MCP where cwd may differ)',
            }),
        async (argv) => {
          try {
            const startDir = applyGlobalFlags(argv as unknown as GlobalFlags)
            const projectRoot = argv.project || (await findProjectRoot(startDir)) || startDir

            process.stderr.write(`dotai MCP: project root = ${projectRoot}\n`)

            const config = await readConfig(projectRoot)
            const aiDir = config?.aiDir || '.ai'
            const knowledgePath = getKnowledgePath(projectRoot, aiDir)

            if (!(await pathExists(knowledgePath))) {
              await ensureDir(knowledgePath)
              process.stderr.write(`dotai MCP: created ${knowledgePath}\n`)
            }

            if (argv.port) {
              process.stderr.write('HTTP SSE transport is not yet implemented. Use --stdio.\n')
              process.exit(1)
            }

            process.stderr.write(`dotai knowledge MCP server v${VERSION} running (stdio)\n`)

            const server = new KnowledgeMcpServer(knowledgePath, projectRoot, aiDir)
            await server.start()
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err)
            process.stderr.write(`Knowledge serve failed: ${message}\n`)
            process.exit(1)
          }
        }
      )

      // ─── knowledge status ───────────────────────────────────
      .command(
        'status',
        'Show knowledge base health',
        (y) => y,
        withProject<any>('Knowledge status', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
          const knowledgePath = getKnowledgePath(projectRoot, aiDir)
          const exists = await pathExists(knowledgePath)

          const modulesDir = join(knowledgePath, 'modules')
          let moduleCount = 0
          if (await pathExists(modulesDir)) {
            const entries = await readdir(modulesDir)
            moduleCount = entries.filter((e) => e.endsWith('.md')).length
          }

          const skeletonFiles = getKnowledgeSkeletonFiles()
          let missingCount = 0
          for (const f of skeletonFiles) {
            if (!(await pathExists(join(aiPath, f.relPath)))) missingCount++
          }

          const skillPath = join(aiPath, 'skills', 'knowledge-scan-skill', 'SKILL.md')
          const hasSkill = await pathExists(skillPath)

          const learnFiles = getKnowledgeInitFiles(config.tools).filter((f) => !f.relPath.startsWith('skills/'))
          let learnCount = 0
          for (const f of learnFiles) {
            if (await pathExists(join(aiPath, f.relPath))) learnCount++
          }

          const populated: Record<string, boolean> = {}
          for (const f of ['gotchas.md', 'patterns.md']) {
            const p = join(knowledgePath, f)
            populated[f] = (await pathExists(p)) && (await readTextFile(p)).includes('### ')
          }

          if (argv.json) {
            console.log(
              JSON.stringify(
                {
                  exists,
                  moduleCount,
                  missingSkeletonFiles: missingCount,
                  hasSkill,
                  learnCommandsInstalled: learnCount,
                  learnCommandsExpected: learnFiles.length,
                  populated,
                },
                null,
                2
              )
            )
            return
          }

          logger.title('dotai knowledge status')
          logger.newline()

          if (!exists) {
            logger.warn('Knowledge directory does not exist')
            logger.dim("Run 'dotai knowledge init' to create it")
            return
          }
          logger.success('Knowledge directory exists')
          logger.info(`${moduleCount} module(s) indexed`)

          if (missingCount > 0) {
            logger.warn(`${missingCount} skeleton file(s) missing — run \`dotai knowledge init\` to restore`)
          } else {
            logger.success('All skeleton files present')
          }

          if (hasSkill) {
            logger.success('Knowledge scan skill installed')
          } else {
            logger.dim('Knowledge scan skill not found — run `dotai knowledge init`')
          }

          if (learnCount > 0) {
            logger.success(`/learn command installed (${learnCount}/${learnFiles.length} tools)`)
          } else {
            logger.dim('/learn command not found — run `dotai knowledge init`')
          }

          for (const [f, hasEntries] of Object.entries(populated)) {
            if (hasEntries) {
              logger.dim(`  ${f} has entries ✓`)
            } else {
              logger.dim(`  ${f} is empty — run /learn to populate`)
            }
          }
        })
      )

      // ─── knowledge lint ─────────────────────────────────────
      .command(
        'lint',
        'Flag stale file references and duplicate entries in .ai/knowledge/',
        (y) => y,
        withProject<any>('Knowledge lint', async ({ projectRoot, aiDir }, argv) => {
          const knowledgePath = getKnowledgePath(projectRoot, aiDir)
          if (!(await pathExists(knowledgePath))) {
            logger.warn('Knowledge directory does not exist. Run `dotai knowledge init` first.')
            return
          }

          const issues: { file: string; type: 'stale-path' | 'duplicate-entry'; message: string }[] = []
          const mdFiles: string[] = []

          const collect = async (dir: string) => {
            const entries = await readdir(dir, { withFileTypes: true })
            for (const e of entries) {
              const full = join(dir, e.name)
              if (e.isDirectory()) await collect(full)
              else if (e.name.endsWith('.md')) mdFiles.push(full)
            }
          }
          await collect(knowledgePath)

          const pathRefRe = /`((?:src|lib|app|apps|packages|tests?|scripts|docs|templates)\/[a-zA-Z0-9._/-]+\.[a-zA-Z0-9]+)`/g

          for (const file of mdFiles) {
            const relFile = normalizeRelPath(projectRoot, file)
            const content = await readTextFile(file)

            // 1. Stale path references
            const seenRefs = new Set<string>()
            for (const m of content.matchAll(pathRefRe)) {
              const ref = m[1]
              if (seenRefs.has(ref)) continue
              seenRefs.add(ref)
              if (!(await pathExists(join(projectRoot, ref)))) {
                issues.push({
                  file: relFile,
                  type: 'stale-path',
                  message: `Referenced path \`${ref}\` no longer exists`,
                })
              }
            }

            // 2. Duplicate ### entries
            const blocks = content.split(/(?=^### )/m).slice(1)
            const seenBodies = new Set<string>()
            for (const block of blocks) {
              const lines = block.split('\n')
              const bodyNorm = lines
                .slice(1)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim()
                .toLowerCase()
              if (!bodyNorm) continue
              if (seenBodies.has(bodyNorm)) {
                issues.push({
                  file: relFile,
                  type: 'duplicate-entry',
                  message: `Duplicate entry: "${bodyNorm.slice(0, 72)}"`,
                })
              } else {
                seenBodies.add(bodyNorm)
              }
            }
          }

          if (argv.json) {
            console.log(JSON.stringify({ ok: issues.length === 0, issues }, null, 2))
            if (issues.length > 0) process.exit(1)
            return
          }

          logger.title('dotai knowledge lint')
          logger.newline()

          if (issues.length === 0) {
            logger.success(`Checked ${mdFiles.length} knowledge file(s) — no stale paths or duplicates found.`)
            return
          }

          for (const issue of issues) {
            logger.warn(`[${issue.type}] ${issue.file}: ${issue.message}`)
          }
          logger.newline()
          logger.error(`${issues.length} issue(s) found. Run \`dotai knowledge compact\` to remove duplicates.`)
          process.exit(1)
        })
      )

      // ─── knowledge compact ──────────────────────────────────
      .command(
        'compact',
        'Deduplicate repeated entries and tidy formatting across .ai/knowledge/',
        (y) =>
          y.option('dry-run', {
            type: 'boolean',
            description: 'Preview compaction without modifying files',
          }),
        withProject<any>('Knowledge compact', async ({ projectRoot, aiDir }, argv) => {
          const knowledgePath = getKnowledgePath(projectRoot, aiDir)
          if (!(await pathExists(knowledgePath))) {
            logger.dim('No knowledge directory found.')
            return
          }

          const dryRun = Boolean(argv['dry-run'])
          const targetFiles: string[] = []
          for (const f of ['gotchas.md', 'patterns.md']) {
            const p = join(knowledgePath, f)
            if (await pathExists(p)) targetFiles.push(p)
          }
          const modulesDir = join(knowledgePath, 'modules')
          if (await pathExists(modulesDir)) {
            for (const f of (await readdir(modulesDir)).filter((e) => e.endsWith('.md'))) {
              targetFiles.push(join(modulesDir, f))
            }
          }

          let totalRemoved = 0
          const perFile: { file: string; removed: number }[] = []

          for (const file of targetFiles) {
            const raw = await readTextFile(file)
            const parts = raw.split(/(?=^### )/m)
            if (parts.length <= 1) continue

            const header = parts[0].trimEnd()
            const seen = new Set<string>()
            const kept: string[] = []
            let removed = 0

            for (const block of parts.slice(1)) {
              const lines = block.trim().split('\n')
              const bodyNorm = lines
                .slice(1)
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim()
                .toLowerCase()
              if (bodyNorm && seen.has(bodyNorm)) {
                removed++
                continue
              }
              if (bodyNorm) seen.add(bodyNorm)
              kept.push(block.trim())
            }

            if (removed > 0) {
              totalRemoved += removed
              const rel = normalizeRelPath(projectRoot, file)
              perFile.push({ file: rel, removed })
              if (!dryRun) {
                await writeTextFile(file, `${header}\n\n${kept.join('\n\n')}\n`)
              }
            }
          }

          if (argv.json) {
            console.log(JSON.stringify({ dryRun, totalRemoved, files: perFile }, null, 2))
            return
          }

          logger.title('dotai knowledge compact')
          logger.newline()

          if (totalRemoved === 0) {
            logger.success('Knowledge base is already compact — no duplicate entries found.')
            return
          }

          for (const item of perFile) {
            logger.success(`${dryRun ? '[DRY RUN] ' : ''}${item.file}: removed ${item.removed} duplicate(s)`)
          }
          logger.newline()
          logger.success(
            dryRun
              ? `[DRY RUN] Would remove ${totalRemoved} duplicate entry(s).`
              : `Compacted knowledge base — removed ${totalRemoved} duplicate entry(s).`
          )
        })
      )

      // ─── knowledge clean ────────────────────────────────────
      .command(
        'clean',
        'Delete knowledge base for fresh start',
        (y) => y.option('yes', { type: 'boolean', description: 'Skip confirmation', alias: 'y' }),
        withProject<any>('Knowledge clean', async ({ projectRoot, config, aiDir }, argv) => {
          const knowledgePath = getKnowledgePath(projectRoot, aiDir)

          if (!(await pathExists(knowledgePath))) {
            logger.dim('No knowledge directory to clean')
            return
          }

          if (!argv.yes) {
            const { promptConfirm } = await import('../utils/prompt')
            const proceed = await promptConfirm(`Delete ${aiDir}/knowledge/ entirely?`, false)
            if (!proceed) {
              logger.dim('Aborted.')
              return
            }
          }

          await rm(knowledgePath, { recursive: true, force: true })
          logger.success('Knowledge base deleted. Run `dotai knowledge init` to rebuild.')

          if (config.knowledge) {
            config.knowledge.enabled = false
            await writeConfig(projectRoot, config)
          }
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai knowledge --help` for usage.')
      .strict(),

  handler: async () => {},
}
