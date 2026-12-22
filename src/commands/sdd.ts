import type { CommandModule } from 'yargs'
import { dirname, join, resolve } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { userInfo } from 'os'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import {
  readConfig,
  writeConfig,
  findProjectRoot,
  getGlobalRoot,
  getSddConfig,
  type DotAiConfig,
} from '../core/config'
import { pathExists, dirExists, countFiles } from '../utils/fs'
import {
  scaffoldSdd,
  scaffoldSddStandalone,
  createFeature,
  validateFeatureName,
  listFeatures,
  detectFeaturePhase,
  archiveFeature,
  migrateV1Feature,
  SDD_SKILLS,
  type FeaturePhaseInfo,
} from '../core/sdd-scaffold'
import {
  readFeatureState,
  writeFeatureState,
  recordGateApproval,
  validateSddFeature,
  type SddTrack,
  type SddGate,
} from '../core/sdd-state'
import { detectStandaloneTools, parseStandaloneToolsFlag } from '../core/standalone'
import { applyGlobalFlags, type GlobalFlags } from '../utils/command'
import { VERSION } from '../version'

const execFileAsync = promisify(execFile)

interface SddArgs extends GlobalFlags {
  force?: boolean
}

interface SddContext {
  projectRoot: string
  config: DotAiConfig | null
  aiDir: string
  aiPath: string
  standalone: boolean
  tools: string[]
}

async function findStandaloneSddRoot(startDir: string): Promise<string | null> {
  let dir = resolve(startDir)
  while (true) {
    if (await dirExists(join(dir, '.ai', 'sdd'))) {
      return dir
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

async function loadSddContext(argv: GlobalFlags): Promise<SddContext> {
  const startDir = applyGlobalFlags(argv)
  const dotaiRoot = argv.global ? getGlobalRoot() : await findProjectRoot(startDir)

  if (dotaiRoot) {
    const config = await readConfig(dotaiRoot)
    if (config) {
      const aiDir = config.aiDir || '.ai'
      return {
        projectRoot: dotaiRoot,
        config,
        aiDir,
        aiPath: join(dotaiRoot, aiDir),
        standalone: false,
        tools: config.tools,
      }
    }
  }

  const standaloneRoot = (await findStandaloneSddRoot(startDir)) || startDir
  const detected = await detectStandaloneTools(standaloneRoot)
  return {
    projectRoot: standaloneRoot,
    config: null,
    aiDir: '.ai',
    aiPath: join(standaloneRoot, '.ai'),
    standalone: true,
    tools: detected.map((t) => t.toolId),
  }
}

function withSddContext<T extends GlobalFlags>(
  commandLabel: string,
  fn: (ctx: SddContext, argv: T) => Promise<void>
): (argv: T) => Promise<void> {
  return async (argv: T) => {
    try {
      const ctx = await loadSddContext(argv)
      await fn(ctx, argv)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(`${commandLabel} failed: ${message}`)
      process.exit(1)
    }
  }
}

async function requireSddInit(aiPath: string): Promise<string> {
  const sddPath = join(aiPath, 'sdd')
  if (!(await pathExists(sddPath))) {
    logger.error('SDD toolkit is not initialized. Run `dotai sdd init` first.')
    process.exit(1)
  }
  return sddPath
}

async function getApproverName(projectRoot: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['config', 'user.name'], { cwd: projectRoot })
    if (stdout.trim()) return stdout.trim()
  } catch {
    // Fallback to OS user
  }
  try {
    return userInfo().username
  } catch {
    return 'developer'
  }
}

function phaseDisplay(info: Pick<FeaturePhaseInfo, 'phase' | 'phaseId' | 'phaseName' | 'awaitingGate'>): string {
  const colors: Record<string, (s: string) => string> = {
    specify: pc.cyan,
    plan: pc.blue,
    build: pc.yellow,
    review: pc.magenta,
    close: pc.green,
    closed: pc.green,
  }
  const colorFn = colors[info.phaseId] || pc.white
  const gateTag = info.awaitingGate ? pc.yellow(` [awaiting ${info.awaitingGate} approval]`) : ''
  return `${colorFn(`Phase ${info.phase}/5 (${info.phaseName})`)}${gateTag}`
}

interface NextAction {
  complete: boolean
  type: 'cli' | 'agent' | 'done'
  command?: string
  agentPhase?: string
  description: string
}

function getNextPhaseRecommendation(info: FeaturePhaseInfo): NextAction {
  if (info.phaseId === 'closed') {
    return {
      complete: true,
      type: 'done',
      command: `dotai sdd archive ${info.name}`,
      description: 'Feature closed! Archive it with `dotai sdd archive`.',
    }
  }

  if (info.awaitingGate) {
    return {
      complete: false,
      type: 'cli',
      command: `dotai sdd approve ${info.name} ${info.awaitingGate}`,
      description: `Review artifacts and approve the ${info.awaitingGate} gate`,
    }
  }

  const descriptions: Record<string, string> = {
    specify: 'Clarify idea and generate spec.md (with REQ-### IDs)',
    plan: 'Generate global design.md and single-file tasks/',
    build:
      info.taskCount > 0
        ? `Build & test remaining tasks (${info.passCount}/${info.taskCount} passed)`
        : 'Implement, test, verify, and commit tasks',
    review: 'Review git diff and generate traceability matrix',
    close: 'Sync .ai/knowledge/, record ADRs, and close feature',
  }

  return {
    complete: false,
    type: 'agent',
    agentPhase: info.phaseId,
    command: `/sdd ${info.name}`,
    description: descriptions[info.phaseId] || 'Continue workflow',
  }
}

function formatToolInvocations(featureName: string, phase: string, tools: string[]): string[] {
  const lines: string[] = []
  if (tools.includes('claude')) lines.push(`Claude Code:  /sdd ${featureName} ${phase}`)
  if (tools.includes('gemini')) lines.push(`Gemini CLI:   /sdd ${featureName} ${phase}`)
  if (tools.includes('copilot')) lines.push(`Copilot:      Prompt "sdd" (${featureName} ${phase})`)
  if (tools.includes('antigravity')) lines.push(`Antigravity:  Workflow "sdd" (${featureName} ${phase})`)
  if (lines.length === 0) lines.push(`/sdd ${featureName} ${phase}`)
  return lines
}

export const sddCommand: CommandModule<{}, SddArgs> = {
  command: 'sdd <subcommand>',
  describe: 'Spec-Driven Development v2 toolkit (5 phases, 3 gates, 1 /sdd command)',
  builder: (yargs) =>
    yargs
      // ─── sdd init ──────────────────────────────────────────
      .command(
        'init',
        'Initialize the SDD v2 toolkit (works with or without dotai init)',
        (y) =>
          y
            .option('force', {
              type: 'boolean',
              description: 'Re-write skills, README, and commands (preserves feature dirs)',
            })
            .option('tools', {
              type: 'string',
              description: 'Comma-separated tools when running without dotai init (e.g. claude,gemini,copilot,antigravity)',
            })
            .option('legacy-aliases', {
              type: 'boolean',
              default: false,
              description: 'Also generate thin legacy /sdd-* alias commands for transition',
            })
            .option('dry-run', {
              type: 'boolean',
              description: 'Show what would be created without writing anything',
            }),
        withSddContext<any>('SDD init', async ({ projectRoot, config, aiDir, aiPath, standalone }, argv) => {
          const parsedTools = parseStandaloneToolsFlag(argv.tools)
          if (parsedTools.invalid) {
            logger.error(
              `Unknown tool: ${parsedTools.invalid}. Supported standalone tools: claude, gemini, copilot, antigravity, codex.`
            )
            process.exit(1)
          }

          logger.title(
            standalone
              ? `dotai sdd init (v2, standalone) — v${VERSION}`
              : `dotai sdd init (v2) — v${VERSION}`
          )
          logger.newline()

          const force = Boolean(argv.force)
          const dryRun = Boolean(argv['dry-run'])
          const legacyAliases = Boolean(argv['legacy-aliases'])
          const sddPath = join(aiPath, 'sdd')

          if (!force && (await pathExists(sddPath))) {
            logger.warn('SDD toolkit already initialized. Nothing was changed.')
            logger.dim('Use --force to re-write skills, README, and /sdd command.')
            return
          }

          if (dryRun) {
            logger.info('[DRY RUN] Preview only — no files will be written:')
            logger.newline()
          }

          let createdFiles: string[]
          let skippedFiles: string[]

          if (config) {
            const res = await scaffoldSdd(projectRoot, aiDir, {
              force,
              dryRun,
              tools: config.tools,
              legacyAliases,
            })
            createdFiles = res.createdFiles
            skippedFiles = res.skippedFiles

            if (!dryRun) {
              config.sdd = {
                enabled: true,
                initializedAt: new Date().toISOString(),
              }
              await writeConfig(projectRoot, config)
            }
          } else {
            const res = await scaffoldSddStandalone(projectRoot, {
              force,
              dryRun,
              tools: parsedTools.tools,
              legacyAliases,
            })
            createdFiles = res.createdFiles
            skippedFiles = res.skippedFiles
          }

          logger.newline()
          logger.success(
            dryRun
              ? `[DRY RUN] Would create ${createdFiles.length} file(s)`
              : `SDD v2 toolkit initialized${standalone ? ' (standalone)' : ''} — ${createdFiles.length} file(s) created`
          )
          if (skippedFiles.length > 0) {
            logger.dim(`${skippedFiles.length} file(s) already existed (skipped)`)
          }
          logger.newline()
          logger.info('Next steps:')
          logger.plain('  1. Create a feature:  dotai sdd new my-feature [--track quick|standard|strict] [--branch]')
          logger.plain('  2. Write your idea:   Edit .ai/sdd/my-feature/idea.md')
          logger.plain('  3. Run your agent:    /sdd my-feature')
        })
      )

      // ─── sdd new ───────────────────────────────────────────
      .command(
        'new <feature-name>',
        'Create a new SDD v2 feature with state.json (supports --track and --branch)',
        (y) =>
          y
            .positional('feature-name', {
              type: 'string',
              description: 'Feature name (lowercase kebab-case)',
              demandOption: true,
            })
            .option('track', {
              type: 'string',
              choices: ['quick', 'standard', 'strict'] as const,
              default: 'standard' as const,
              description: 'Workflow track: quick (3 phases, 1 gate), standard (5 phases, 3 gates), strict (+ independent review)',
            })
            .option('branch', {
              alias: 'b',
              type: 'boolean',
              default: false,
              description: 'Create and switch to git branch sdd/<feature-name>',
            }),
        withSddContext<any>('SDD new', async ({ projectRoot, aiDir, aiPath }, argv) => {
          const featureName = argv['feature-name'] as string
          const track = (argv.track || 'standard') as SddTrack
          const sddPath = await requireSddInit(aiPath)

          logger.title(`dotai sdd new — ${featureName} (${track})`)
          logger.newline()

          const validationError = validateFeatureName(featureName)
          if (validationError) {
            logger.error(validationError)
            process.exit(1)
          }

          const featurePath = join(sddPath, featureName)
          if (await pathExists(featurePath)) {
            logger.error(`Feature '${featureName}' already exists at ${aiDir}/sdd/${featureName}/`)
            process.exit(1)
          }

          let branch: string | undefined
          let baseBranch: string | undefined

          if (argv.branch) {
            try {
              const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
                cwd: projectRoot,
              })
              baseBranch = stdout.trim()
              branch = `sdd/${featureName}`
              await execFileAsync('git', ['checkout', '-b', branch], { cwd: projectRoot })
              logger.success(`Switched to new git branch '${branch}' (base: ${baseBranch})`)
            } catch (err) {
              logger.error(
                `Failed to create git branch sdd/${featureName}: ${err instanceof Error ? err.message : String(err)}`
              )
              process.exit(1)
            }
          }

          const createdFiles = await createFeature(sddPath, featureName, aiDir, {
            track,
            branch,
            baseBranch,
          })
          for (const f of createdFiles) {
            logger.success(f)
          }

          logger.newline()
          logger.success(`Feature '${featureName}' created (track: ${track})`)
          logger.newline()
          logger.info('Next step:')
          logger.plain(`  1. Edit ${aiDir}/sdd/${featureName}/idea.md`)
          logger.plain(`  2. Run: /sdd ${featureName}`)
        })
      )

      // ─── sdd approve ───────────────────────────────────────
      .command(
        'approve <feature-name> [gate]',
        'Approve a human review gate (spec | plan | review) in state.json',
        (y) =>
          y
            .positional('feature-name', {
              type: 'string',
              description: 'Feature name',
              demandOption: true,
            })
            .positional('gate', {
              type: 'string',
              choices: ['spec', 'plan', 'review'] as const,
              description: 'Gate to approve (auto-detects awaiting gate if omitted)',
            })
            .option('note', {
              alias: 'm',
              type: 'string',
              description: 'Optional approval note',
            }),
        withSddContext<any>('SDD approve', async ({ projectRoot, aiDir, aiPath }, argv) => {
          const featureName = argv['feature-name'] as string
          const sddPath = await requireSddInit(aiPath)
          const featurePath = join(sddPath, featureName)

          if (!(await pathExists(featurePath))) {
            logger.error(`Feature '${featureName}' not found at ${aiDir}/sdd/${featureName}/`)
            process.exit(1)
          }

          const state = await readFeatureState(featurePath)
          if (!state) {
            logger.error(`No state.json found for '${featureName}'. Run \`dotai sdd migrate ${featureName}\` first.`)
            process.exit(1)
          }

          const info = await detectFeaturePhase(featurePath)
          const gate = (argv.gate as SddGate | undefined) || info.awaitingGate
          if (!gate) {
            logger.error(
              `No gate is currently awaiting approval for '${featureName}'. Specify explicitly: spec | plan | review`
            )
            process.exit(1)
          }

          const approver = await getApproverName(projectRoot)
          recordGateApproval(state, gate, approver, argv.note)
          await writeFeatureState(featurePath, state)

          if (argv.json) {
            console.log(JSON.stringify({ feature: featureName, gate, approval: state.approvals[gate], nextPhase: state.phase }, null, 2))
            return
          }

          logger.title(`dotai sdd approve — ${featureName}`)
          logger.newline()
          logger.success(`Approved '${gate}' gate (by ${approver})`)
          logger.info(`Feature advanced to phase: ${pc.bold(state.phase)}`)
          logger.dim(`Run: /sdd ${featureName}`)
        })
      )

      // ─── sdd validate ──────────────────────────────────────
      .command(
        'validate [feature-name]',
        'Validate REQ coverage, task criteria/tests, and dependency cycles',
        (y) =>
          y.positional('feature-name', {
            type: 'string',
            description: 'Feature name (validates all active features if omitted)',
          }),
        withSddContext<any>('SDD validate', async ({ aiDir, aiPath }, argv) => {
          const sddPath = await requireSddInit(aiPath)
          const featureName = argv['feature-name'] as string | undefined
          const targets = featureName ? [featureName] : await listFeatures(sddPath)

          if (targets.length === 0) {
            if (argv.json) console.log(JSON.stringify({ valid: true, results: [] }, null, 2))
            else logger.dim('No active SDD features to validate.')
            return
          }

          const results = []
          for (const name of targets) {
            const fp = join(sddPath, name)
            if (!(await pathExists(fp))) {
              logger.error(`Feature '${name}' not found at ${aiDir}/sdd/${name}/`)
              process.exit(1)
            }
            results.push(await validateSddFeature(fp, name))
          }

          const allValid = results.every((r) => r.valid)

          if (argv.json) {
            console.log(JSON.stringify({ valid: allValid, results }, null, 2))
            if (!allValid) process.exit(1)
            return
          }

          logger.title('dotai sdd validate')
          logger.newline()

          for (const r of results) {
            if (r.valid && r.issues.length === 0) {
              logger.success(
                `${pc.bold(r.feature)} — valid (${r.requirements.length} reqs, ${r.taskIds.length} tasks)`
              )
            } else {
              const fn = r.valid ? logger.warn : logger.error
              fn(`${pc.bold(r.feature)} — ${r.issues.length} issue(s)`)
              for (const issue of r.issues) {
                const tag = issue.severity === 'error' ? pc.red(`[${issue.code}]`) : pc.yellow(`[${issue.code}]`)
                logger.plain(`    ${tag} ${issue.message}`)
              }
            }
          }

          if (!allValid) process.exit(1)
        })
      )

      // ─── sdd archive ───────────────────────────────────────
      .command(
        'archive <feature-name>',
        'Move a completed feature into .ai/sdd/_archive/',
        (y) =>
          y.positional('feature-name', {
            type: 'string',
            description: 'Feature name to archive',
            demandOption: true,
          }),
        withSddContext<any>('SDD archive', async ({ aiDir, aiPath }, argv) => {
          const featureName = argv['feature-name'] as string
          const sddPath = await requireSddInit(aiPath)
          const featurePath = join(sddPath, featureName)

          if (!(await dirExists(featurePath))) {
            logger.error(`Active feature '${featureName}' not found at ${aiDir}/sdd/${featureName}/`)
            process.exit(1)
          }

          if (await pathExists(join(sddPath, '_archive', featureName))) {
            logger.error(`An archived feature named '${featureName}' already exists.`)
            process.exit(1)
          }

          await archiveFeature(sddPath, featureName)

          if (argv.json) {
            console.log(JSON.stringify({ archived: featureName, path: `${aiDir}/sdd/_archive/${featureName}` }, null, 2))
            return
          }

          logger.success(`Archived '${featureName}' → ${aiDir}/sdd/_archive/${featureName}`)
          logger.dim('View archived features with: dotai sdd list --archived')
        })
      )

      // ─── sdd migrate ───────────────────────────────────────
      .command(
        'migrate [feature-name]',
        'Migrate legacy 8-phase SDD features into v2 single-file tasks + state.json',
        (y) =>
          y
            .positional('feature-name', {
              type: 'string',
              description: 'Feature name (migrates all active features if omitted)',
            })
            .option('dry-run', {
              type: 'boolean',
              description: 'Preview migration without writing files',
            }),
        withSddContext<any>('SDD migrate', async ({ aiDir, aiPath }, argv) => {
          const sddPath = await requireSddInit(aiPath)
          const featureName = argv['feature-name'] as string | undefined
          const dryRun = Boolean(argv['dry-run'])
          const targets = featureName ? [featureName] : await listFeatures(sddPath)

          if (targets.length === 0) {
            logger.dim('No features found to migrate.')
            return
          }

          const report = []
          for (const name of targets) {
            const fp = join(sddPath, name)
            if (!(await dirExists(fp))) {
              logger.error(`Feature '${name}' not found at ${aiDir}/sdd/${name}/`)
              process.exit(1)
            }
            const res = await migrateV1Feature(fp, name, { dryRun })
            report.push({ feature: name, ...res })
          }

          if (argv.json) {
            console.log(JSON.stringify({ dryRun, report }, null, 2))
            return
          }

          logger.title('dotai sdd migrate')
          logger.newline()
          for (const item of report) {
            logger.success(
              `${dryRun ? '[DRY RUN] ' : ''}${pc.bold(item.feature)} — ${item.migratedTasks} task(s) merged${item.createdSpec ? ', spec.md created' : ''}${item.createdState ? ', state.json created' : ''}`
            )
          }
        })
      )

      // ─── sdd list ──────────────────────────────────────────
      .command(
        'list',
        'List SDD features and their current phase',
        (y) =>
          y.option('archived', {
            type: 'boolean',
            default: false,
            description: 'List archived features instead of active ones',
          }),
        withSddContext<any>('SDD list', async ({ aiPath }, argv) => {
          const sddPath = await requireSddInit(aiPath)
          const archived = Boolean(argv.archived)
          const features = await listFeatures(sddPath, { archived })
          const baseDir = archived ? join(sddPath, '_archive') : sddPath
          const infos = await Promise.all(features.map((name) => detectFeaturePhase(join(baseDir, name))))

          if (argv.json) {
            console.log(JSON.stringify(infos, null, 2))
            return
          }

          logger.title(archived ? 'dotai sdd list --archived' : `dotai sdd list — v${VERSION}`)
          logger.newline()

          if (infos.length === 0) {
            logger.dim(archived ? 'No archived features.' : 'No active features found.')
            if (!archived) logger.dim('Create one with: dotai sdd new <feature-name>')
            return
          }

          for (const info of infos) {
            const phase = phaseDisplay(info)
            const stats: string[] = [info.track]
            if (info.taskCount > 0) stats.push(`${info.passCount}/${info.taskCount} tasks passed`)
            if (info.branch) stats.push(`branch: ${info.branch}`)
            logger.plain(`  ${pc.bold(info.name)}  ${phase} ${pc.gray(`(${stats.join(', ')})`)}`)
          }

          logger.newline()
          logger.dim(`${infos.length} ${archived ? 'archived' : 'active'} feature(s)`)
        })
      )

      // ─── sdd status ────────────────────────────────────────
      .command(
        'status [feature-name]',
        'Show detailed 5-phase status and gate approvals for an SDD feature',
        (y) =>
          y.positional('feature-name', {
            type: 'string',
            description: 'Feature name (shows overview if omitted)',
          }),
        withSddContext<any>('SDD status', async ({ projectRoot, config, aiDir, aiPath, standalone, tools }, argv) => {
          const sddPath = await requireSddInit(aiPath)
          const featureName = argv['feature-name'] as string | undefined

          if (!featureName) {
            const sddConfig = config ? getSddConfig(config) : { enabled: true }
            const features = await listFeatures(sddPath)
            const archivedFeatures = await listFeatures(sddPath, { archived: true })
            const standaloneTargets = standalone ? await detectStandaloneTools(projectRoot) : []
            let missingSkills = 0
            for (const skill of SDD_SKILLS) {
              if (standalone) {
                let found = false
                for (const t of standaloneTargets) {
                  if (await pathExists(join(projectRoot, t.skillsDir, skill.dirName, 'SKILL.md'))) {
                    found = true
                    break
                  }
                }
                if (!found) missingSkills++
              } else if (!(await pathExists(join(aiPath, 'skills', skill.dirName, 'SKILL.md')))) {
                missingSkills++
              }
            }

            if (argv.json) {
              const featureInfos = await Promise.all(
                features.map((f) => detectFeaturePhase(join(sddPath, f)))
              )
              console.log(
                JSON.stringify(
                  {
                    enabled: sddConfig.enabled,
                    standalone,
                    initializedAt: sddConfig.initializedAt,
                    missingSkills,
                    archivedCount: archivedFeatures.length,
                    features: featureInfos,
                  },
                  null,
                  2
                )
              )
              return
            }

            logger.title(`dotai sdd status — v${VERSION}`)
            logger.newline()
            if (standalone) logger.success('SDD v2 Toolkit: initialized (standalone)')
            else if (sddConfig.enabled) logger.success('SDD v2 Toolkit: initialized')
            else logger.dim('SDD Toolkit: not initialized')

            logger.info(`${features.length} active feature(s), ${archivedFeatures.length} archived`)
            if (missingSkills > 0) {
              logger.warn(
                standalone
                  ? `${missingSkills} skill file(s) missing — run \`dotai sdd init --force\` to restore`
                  : `${missingSkills} skill file(s) missing — run \`dotai doctor --fix\` to restore`
              )
            } else {
              logger.success(`All ${SDD_SKILLS.length} SDD v2 skill files present`)
            }
            return
          }

          const featurePath = join(sddPath, featureName)
          if (!(await pathExists(featurePath))) {
            logger.error(`Feature '${featureName}' not found at ${aiDir}/sdd/${featureName}/`)
            process.exit(1)
          }

          const info = await detectFeaturePhase(featurePath)
          const next = getNextPhaseRecommendation(info)

          if (argv.json) {
            console.log(JSON.stringify({ ...info, next }, null, 2))
            return
          }

          logger.title(`dotai sdd status — ${featureName} (${info.track} track)`)
          logger.newline()

          const phases =
            info.track === 'quick'
              ? [
                  { num: 1, id: 'specify', name: 'Specify', done: info.hasSpec && info.approvals.spec.approved, gate: 'spec' as SddGate },
                  { num: 3, id: 'build', name: 'Build', done: info.allPassed },
                  { num: 5, id: 'close', name: 'Close', done: info.phaseId === 'closed' },
                ]
              : [
                  { num: 1, id: 'specify', name: 'Specify', done: info.hasSpec && info.approvals.spec.approved, gate: 'spec' as SddGate },
                  { num: 2, id: 'plan', name: 'Plan', done: info.taskCount > 0 && info.approvals.plan.approved, gate: 'plan' as SddGate },
                  { num: 3, id: 'build', name: 'Build', done: info.allPassed },
                  { num: 4, id: 'review', name: 'Review', done: info.hasCodeReview && info.approvals.review.approved, gate: 'review' as SddGate },
                  { num: 5, id: 'close', name: 'Close', done: info.phaseId === 'closed' },
                ]

          for (const p of phases) {
            const isCurrent = info.phaseId === p.id
            const icon = p.done ? pc.green('✓') : isCurrent ? pc.yellow('◐') : pc.gray('○')
            const label = p.done
              ? `Phase ${p.num}: ${p.name}`
              : isCurrent
                ? pc.bold(pc.yellow(`Phase ${p.num}: ${p.name}`))
                : pc.gray(`Phase ${p.num}: ${p.name}`)
            let gateInfo = ''
            if (p.gate) {
              const ap = info.approvals[p.gate]
              gateInfo = ap.approved
                ? pc.green(` [approved${ap.by ? ` by ${ap.by}` : ''}]`)
                : info.awaitingGate === p.gate
                  ? pc.yellow(' [awaiting approval]')
                  : ''
            }
            logger.plain(`  ${icon} ${label}${gateInfo}`)
          }

          logger.newline()
          if (info.branch) logger.info(`Branch: ${info.branch}`)
          if (info.taskCount > 0) logger.info(`Tasks:  ${info.passCount}/${info.taskCount} passed`)

          logger.newline()
          if (next.complete) {
            logger.success(next.description)
          } else {
            logger.info(`Next: ${next.description}`)
            if (next.type === 'cli' && next.command) {
              logger.plain(`  ${pc.cyan(next.command)}`)
            } else if (next.agentPhase) {
              for (const line of formatToolInvocations(featureName, next.agentPhase, tools)) {
                logger.dim(`  ${line}`)
              }
            }
          }
        })
      )

      // ─── sdd next ──────────────────────────────────────────
      .command(
        'next [feature-name]',
        'Show the exact next CLI or /sdd command for a feature',
        (y) =>
          y.positional('feature-name', {
            type: 'string',
            description: 'Feature name (lists all active features if omitted)',
          }),
        withSddContext<any>('SDD next', async ({ aiDir, aiPath, tools }, argv) => {
          const sddPath = await requireSddInit(aiPath)
          const featureName = argv['feature-name'] as string | undefined
          const targets = featureName ? [featureName] : await listFeatures(sddPath)

          if (targets.length === 0) {
            if (argv.json) {
              console.log(JSON.stringify({ features: [], suggestion: 'dotai sdd new <feature-name>' }, null, 2))
            } else {
              logger.dim('No SDD features found. Start one with:')
              logger.plain('  dotai sdd new <feature-name>')
            }
            return
          }

          const results = []
          for (const name of targets) {
            const featurePath = join(sddPath, name)
            if (!(await pathExists(featurePath))) {
              logger.error(`Feature '${name}' not found at ${aiDir}/sdd/${name}/`)
              process.exit(1)
            }
            const info = await detectFeaturePhase(featurePath)
            const next = getNextPhaseRecommendation(info)
            const commands =
              next.type === 'cli' && next.command
                ? [next.command]
                : next.agentPhase
                  ? formatToolInvocations(name, next.agentPhase, tools)
                  : []
            results.push({
              feature: name,
              track: info.track,
              phase: info.phase,
              phaseId: info.phaseId,
              phaseName: info.phaseName,
              awaitingGate: info.awaitingGate,
              next,
              commands,
            })
          }

          if (argv.json) {
            console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2))
            return
          }

          logger.title('dotai sdd next')
          logger.newline()

          for (const r of results) {
            logger.plain(`${pc.bold(r.feature)}  ${phaseDisplay(r)}`)
            if (r.next.complete) {
              logger.success(`  ${r.next.description}`)
            } else {
              logger.info(`  ${r.next.description}`)
              for (const cmd of r.commands) {
                logger.plain(`    ${pc.cyan(cmd)}`)
              }
            }
            logger.newline()
          }
        })
      )

      // ─── sdd remove ────────────────────────────────────────
      .command(
        'remove <feature-name>',
        'Remove an SDD feature and all its artifacts',
        (y) =>
          y
            .positional('feature-name', {
              type: 'string',
              description: 'Feature name to remove',
              demandOption: true,
            })
            .option('yes', { type: 'boolean', description: 'Skip confirmation', alias: 'y' }),
        withSddContext<any>('SDD remove', async ({ aiDir, aiPath }, argv) => {
          const featureName = argv['feature-name'] as string
          const sddPath = await requireSddInit(aiPath)

          logger.title(`dotai sdd remove — ${featureName}`)
          logger.newline()

          const activePath = join(sddPath, featureName)
          const archivedPath = join(sddPath, '_archive', featureName)
          const featurePath = (await dirExists(activePath))
            ? activePath
            : (await dirExists(archivedPath))
              ? archivedPath
              : null

          if (!featurePath) {
            logger.error(`Feature '${featureName}' not found in ${aiDir}/sdd/`)
            process.exit(1)
          }

          const info = await detectFeaturePhase(featurePath)
          const fileCount = await countFiles(featurePath)

          logger.info(`Feature: ${pc.bold(featureName)} (${info.track})`)
          logger.info(`Current: ${phaseDisplay(info)}`)
          logger.info(`Files:   ${fileCount} file(s)`)
          logger.newline()

          if (!argv.yes) {
            const { promptConfirm } = await import('../utils/prompt')
            const confirmed = await promptConfirm(
              `Delete feature '${featureName}' and all ${fileCount} file(s)? This cannot be undone.`,
              false
            )
            if (!confirmed) {
              logger.dim('Aborted.')
              return
            }
          }

          const { rm } = await import('fs/promises')
          await rm(featurePath, { recursive: true, force: true })

          logger.newline()
          logger.success(`Feature '${featureName}' removed — ${fileCount} file(s) deleted`)
        })
      )
      .demandCommand(1, 'Specify a subcommand. Run `dotai sdd --help` for usage.')
      .strict(),

  handler: async () => {},
}
