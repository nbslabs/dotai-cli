import { join, basename } from 'path'
import { readdir, rename, rm } from 'fs/promises'
import { ensureDir, writeTextFile, pathExists, readTextFile } from '../utils/fs'
import { logger } from '../utils/logger'
import { loadTemplate } from './templates'
import { getAllToolIds, getCommandTargets, type CommandFormat } from './registry'
import { detectStandaloneTools } from './standalone'
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  recordManifestEntry,
} from './manifest'
import {
  createInitialState,
  readFeatureState,
  writeFeatureState,
  readFeatureTasks,
  type SddTrack,
  type SddGate,
  type SddPhaseId,
  type SddFeatureState,
} from './sdd-state'

// ─── Skill Registry (5 focused v2 skills) ───────────────────────────

export interface SddSkillDefinition {
  dirName: string
  phase: number
  phaseId: Exclude<SddPhaseId, 'closed'>
  getContent: () => string
}

export const SDD_SKILLS: SddSkillDefinition[] = [
  {
    dirName: 'sdd-specify-skill',
    phase: 1,
    phaseId: 'specify',
    getContent: () => loadTemplate('sdd/skills/sdd-specify-skill.md'),
  },
  {
    dirName: 'sdd-plan-skill',
    phase: 2,
    phaseId: 'plan',
    getContent: () => loadTemplate('sdd/skills/sdd-plan-skill.md'),
  },
  {
    dirName: 'sdd-build-skill',
    phase: 3,
    phaseId: 'build',
    getContent: () => loadTemplate('sdd/skills/sdd-build-skill.md'),
  },
  {
    dirName: 'sdd-review-skill',
    phase: 4,
    phaseId: 'review',
    getContent: () => loadTemplate('sdd/skills/sdd-review-skill.md'),
  },
  {
    dirName: 'sdd-close-skill',
    phase: 5,
    phaseId: 'close',
    getContent: () => loadTemplate('sdd/skills/sdd-close-skill.md'),
  },
]

// ─── Single /sdd Router Command Templates ───────────────────────────

function buildRouterBody(skillsDir = '.ai/skills'): string {
  return `Route Spec-Driven Development (SDD v2) using \`.ai/sdd/\` and \`state.json\`.

Arguments: <ARGS>

## Dispatch Rules
1. **No arguments**: List active feature directories in \`.ai/sdd/\` (excluding \`_template-feature\` and \`_archive\`), read each feature's \`state.json\`, and show the current phase + suggested next action.
2. **\`<feature>\` (no phase verb)**: Read \`.ai/sdd/<feature>/state.json\`:
   - Enforce human gates: if the next phase requires an approval not yet marked \`approved: true\` in \`state.json\`, STOP and tell the developer to run \`dotai sdd approve <feature> <gate>\`.
   - Otherwise run the skill for the current/next phase:
     - \`specify\` → \`${skillsDir}/sdd-specify-skill/SKILL.md\`
     - \`plan\`    → \`${skillsDir}/sdd-plan-skill/SKILL.md\` (skipped for \`quick\` track)
     - \`build\`   → \`${skillsDir}/sdd-build-skill/SKILL.md\`
     - \`review\`  → \`${skillsDir}/sdd-review-skill/SKILL.md\` (skipped for \`quick\` track)
     - \`close\`   → \`${skillsDir}/sdd-close-skill/SKILL.md\`
3. **\`<feature> <phase>\`** (\`specify\`, \`plan\`, \`build\`, \`review\`, \`close\`): Run that phase's skill directly (still checking required gate approvals in \`state.json\`).
4. **\`<feature> amend "<change>"\`**: Update \`spec.md\` with the change request (keeping existing \`REQ-###\` IDs stable, adding new IDs), update only affected tasks in \`tasks/\`, mark affected tasks \`status: pending\`, and ask the developer to re-approve if scope changed.
`
}

function renderRouterCommand(format: CommandFormat, skillsDir = '.ai/skills'): string {
  const routerBody = buildRouterBody(skillsDir)
  switch (format) {
    case 'claude-md':
      return `---
description: "Run the next SDD v2 phase (or explicit phase / amend) for a feature"
argument-hint: "[feature] [specify|plan|build|review|close|amend]"
---

# /sdd

${routerBody.replace('<ARGS>', '$ARGUMENTS')}`

    case 'gemini-toml':
      return `description = "Run the next SDD v2 phase (or explicit phase / amend) for a feature"
prompt = """
${routerBody.replace('<ARGS>', '{{args}}')}"""
`

    case 'copilot-prompt':
      return `---
mode: agent
description: "Run the next SDD v2 phase (or explicit phase / amend) for a feature"
---

${routerBody.replace('<ARGS>', '${input:args:Feature name and optional phase (e.g. my-feature build)}')}
`

    case 'antigravity-md':
      return `---
description: "Run the next SDD v2 phase (or explicit phase / amend) for a feature"
---

# /sdd

${routerBody.replace('<ARGS>', '$ARGUMENTS')}`
  }
}

// Optional thin legacy aliases for v3 -> v4 transition (`--legacy-aliases`)
const LEGACY_ALIASES: { name: string; phase: Exclude<SddPhaseId, 'closed'>; description: string }[] = [
  { name: 'sdd-specify', phase: 'specify', description: '[Alias] Phase 1: Specify (use /sdd <feature> specify)' },
  { name: 'sdd-plan', phase: 'plan', description: '[Alias] Phase 2: Plan (use /sdd <feature> plan)' },
  { name: 'sdd-implement', phase: 'build', description: '[Alias] Phase 3: Build (use /sdd <feature> build)' },
  { name: 'sdd-review', phase: 'review', description: '[Alias] Phase 4: Review (use /sdd <feature> review)' },
  { name: 'sdd-sync', phase: 'close', description: '[Alias] Phase 5: Close (use /sdd <feature> close)' },
]

function renderLegacyAlias(
  alias: (typeof LEGACY_ALIASES)[number],
  format: CommandFormat,
  skillsDir = '.ai/skills'
): string {
  const skill = `sdd-${alias.phase}-skill`
  switch (format) {
    case 'claude-md':
      return `---
description: "${alias.description}"
argument-hint: "<feature-name>"
---

Read and follow \`${skillsDir}/${skill}/SKILL.md\` for feature \`$ARGUMENTS\` (alias for \`/sdd $ARGUMENTS ${alias.phase}\`).
`
    case 'gemini-toml':
      return `description = "${alias.description}"
prompt = """
Read and follow ${skillsDir}/${skill}/SKILL.md for feature {{args}} (alias for /sdd {{args}} ${alias.phase}).
"""
`
    case 'copilot-prompt':
      return `---
mode: agent
description: "${alias.description}"
---

Read and follow \`${skillsDir}/${skill}/SKILL.md\` for feature \${input:feature:Feature name in .ai/sdd/} (alias for \`/sdd <feature> ${alias.phase}\`).
`
    case 'antigravity-md':
      return `---
description: "${alias.description}"
---

Read and follow \`${skillsDir}/${skill}/SKILL.md\` for the specified feature (alias for \`/sdd <feature> ${alias.phase}\`).
`
  }
}

const AI_MD_APPEND = `

## SDD Toolkit

This project uses the 5-phase Spec-Driven Development workflow (\`dotai sdd\`).

- Read \`.ai/sdd/README.md\` and \`.ai/sdd/<feature>/state.json\` before working on any SDD feature.
- Use \`/sdd <feature>\` to run the next phase; never bypass an unapproved human gate in \`state.json\`.
`

// ─── Phase & Verdict Detection ──────────────────────────────────────

export interface FeaturePhaseInfo {
  name: string
  version: 1 | 2
  track: SddTrack
  phase: number           // 1..5 (0 = empty, 5 = close/closed)
  phaseId: SddPhaseId
  phaseName: string
  hasSpec: boolean
  hasDesign: boolean
  taskCount: number
  doneCount: number
  passCount: number
  allPassed: boolean
  hasCodeReview: boolean
  hasSynced: boolean
  awaitingGate?: SddGate
  approvals: SddFeatureState['approvals']
  branch?: string
}

export function parseEvaluationVerdict(content: string): 'pass' | 'fail' | 'unknown' {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (fmMatch) {
    const verdictLine = fmMatch[1].match(/^verdict:\s*(pass|fail)\b/im)
    if (verdictLine) {
      return verdictLine[1].toLowerCase() as 'pass' | 'fail'
    }
  }

  if (
    /overall\s+verdict[:\s]*\*?\*?pass\*?\*?/i.test(content) ||
    /verdict[:\s]*\*\*?pass\*\*?/i.test(content) ||
    /^#+.*\bpass\b/im.test(content)
  ) {
    return 'pass'
  }

  if (
    /overall\s+verdict[:\s]*\*?\*?fail\*?\*?/i.test(content) ||
    /verdict[:\s]*\*\*?fail\*\*?/i.test(content)
  ) {
    return 'fail'
  }

  return 'unknown'
}

const PHASE_NUM_MAP: Record<SddPhaseId, { num: number; label: string }> = {
  specify: { num: 1, label: 'Specify' },
  plan: { num: 2, label: 'Plan' },
  build: { num: 3, label: 'Build' },
  review: { num: 4, label: 'Review' },
  close: { num: 5, label: 'Close' },
  closed: { num: 5, label: 'Closed' },
}

/**
 * Inspect a feature directory using `state.json` (v2 single source of truth)
 * combined with live task/artifact inspection (with graceful legacy v1 fallback).
 */
export async function detectFeaturePhase(featurePath: string): Promise<FeaturePhaseInfo> {
  const name = basename(featurePath) || 'unknown'
  const state = await readFeatureState(featurePath)

  const specPath = join(featurePath, 'spec.md')
  const legacyReqPath = join(featurePath, 'requirements.md')
  let hasSpec = false
  for (const p of [specPath, legacyReqPath]) {
    if (await pathExists(p)) {
      const content = await readTextFile(p)
      const isPlaceholder =
        content.includes('<!-- placeholder: spec-not-generated -->') ||
        (content.includes('This file is generated by the Requirements Agent') &&
          !content.includes('## Functional Requirements'))
      if (!isPlaceholder) {
        hasSpec = true
        break
      }
    }
  }

  const hasDesign = await pathExists(join(featurePath, 'design.md'))
  const hasCodeReview = await pathExists(join(featurePath, 'code-review.md'))
  const hasSynced = await pathExists(join(featurePath, '.synced'))

  const tasks = await readFeatureTasks(featurePath)
  const taskCount = tasks.length

  // Count completed/passing tasks from task frontmatter OR state.json OR legacy evaluation/*.result.md
  let doneCount = 0
  let passCount = 0

  if (taskCount > 0) {
    const evalDir = join(featurePath, 'evaluation')
    const hasLegacyEval = await pathExists(evalDir)
    const legacyResults = hasLegacyEval
      ? (await readdir(evalDir)).filter((f) => f.endsWith('.result.md'))
      : []

    for (const task of tasks) {
      const st = state?.tasks?.[task.id]
      const status = task.status || st?.status
      const verdict = task.verdict || st?.verdict

      if (verdict === 'pass') {
        doneCount++
        passCount++
      } else if (status === 'done' || status === 'failed' || verdict === 'fail') {
        doneCount++
      } else if (legacyResults.length > 0) {
        const base = task.file.replace(/\.task\.md$|\.md$/, '')
        const matchResult = legacyResults.find((r) => r === `${base}.result.md`)
        if (matchResult) {
          doneCount++
          const resContent = await readTextFile(join(evalDir, matchResult))
          if (parseEvaluationVerdict(resContent) === 'pass') passCount++
        }
      }
    }
  }

  const allPassed = taskCount > 0 && passCount >= taskCount
  const track: SddTrack = state?.track || 'standard'
  const approvals = state?.approvals ?? {
    spec: { approved: false },
    plan: { approved: false },
    review: { approved: false },
  }

  // Determine effective phaseId and whether a human gate is currently awaiting approval
  let phaseId: SddPhaseId = state?.phase || 'specify'
  let awaitingGate: SddGate | undefined

  if (hasSynced || state?.phase === 'closed') {
    phaseId = 'closed'
  } else if (hasCodeReview) {
    if (approvals.review.approved) {
      phaseId = 'close'
    } else {
      phaseId = 'review'
      awaitingGate = 'review'
    }
  } else if (allPassed) {
    phaseId = track === 'quick' ? 'close' : 'review'
  } else if (
    (track === 'quick' && approvals.spec.approved) ||
    (track !== 'quick' && approvals.plan.approved) ||
    doneCount > 0
  ) {
    phaseId = 'build'
  } else if (track !== 'quick' && (hasDesign || taskCount > 0)) {
    phaseId = 'plan'
    if (!approvals.plan.approved && taskCount > 0) {
      awaitingGate = 'plan'
    }
  } else if (hasSpec) {
    if (approvals.spec.approved) {
      phaseId = track === 'quick' ? 'build' : 'plan'
    } else {
      phaseId = 'specify'
      awaitingGate = 'spec'
    }
  } else {
    phaseId = 'specify'
  }

  const mapped = PHASE_NUM_MAP[phaseId]
  return {
    name,
    version: state ? 2 : 1,
    track,
    phase: mapped.num,
    phaseId,
    phaseName: mapped.label,
    hasSpec,
    hasDesign,
    taskCount,
    doneCount,
    passCount,
    allPassed,
    hasCodeReview,
    hasSynced,
    awaitingGate,
    approvals,
    branch: state?.branch,
  }
}

/**
 * List active or archived features inside `.ai/sdd/`.
 */
export async function listFeatures(
  sddPath: string,
  opts: { archived?: boolean } = {}
): Promise<string[]> {
  const targetDir = opts.archived ? join(sddPath, '_archive') : sddPath
  if (!(await pathExists(targetDir))) return []

  const entries = await readdir(targetDir, { withFileTypes: true })
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('_'))
    .map((e) => e.name)
    .sort()
}

/**
 * Archive a feature directory by moving it to `.ai/sdd/_archive/<name>`.
 */
export async function archiveFeature(sddPath: string, featureName: string): Promise<string> {
  const src = join(sddPath, featureName)
  const archiveDir = join(sddPath, '_archive')
  const dest = join(archiveDir, featureName)

  const state = await readFeatureState(src)
  if (state) {
    state.phase = 'closed'
    await writeFeatureState(src, state)
  }

  await ensureDir(archiveDir)
  await rename(src, dest)
  return dest
}

/**
 * Migrate a legacy v1 8-phase feature into v2 single-file tasks + `spec.md` + `state.json`.
 * Preserves legacy files in `_legacy/` inside the feature directory.
 */
export async function migrateV1Feature(
  featurePath: string,
  featureName: string,
  opts: { dryRun?: boolean } = {}
): Promise<{ migratedTasks: number; createdSpec: boolean; createdState: boolean }> {
  const dryRun = Boolean(opts.dryRun)
  let migratedTasks = 0
  let createdSpec = false
  let createdState = false

  // 1. requirements.md -> spec.md
  const reqPath = join(featurePath, 'requirements.md')
  const specPath = join(featurePath, 'spec.md')
  if ((await pathExists(reqPath)) && !(await pathExists(specPath))) {
    const reqContent = await readTextFile(reqPath)
    if (!dryRun) {
      await writeTextFile(specPath, reqContent)
    }
    createdSpec = true
  }

  // 2. Merge tasks/*.task.md + plans/*.plan.md + evaluation/*.evaluation.md + evaluation/*.result.md
  const tasksDir = join(featurePath, 'tasks')
  const plansDir = join(featurePath, 'plans')
  const evalDir = join(featurePath, 'evaluation')
  const legacyDir = join(featurePath, '_legacy')
  const taskStates: SddFeatureState['tasks'] = {}

  if (await pathExists(tasksDir)) {
    const legacyTaskFiles = (await readdir(tasksDir)).filter((f) => f.endsWith('.task.md')).sort()

    for (const tf of legacyTaskFiles) {
      const slug = tf.replace(/\.task\.md$/, '')
      const numMatch = slug.match(/^(\d+)/)
      const taskId = numMatch ? `T${numMatch[1].padStart(2, '0')}` : slug
      const newFileName = `${slug}.md`

      const taskBody = await readTextFile(join(tasksDir, tf))
      const planFile = join(plansDir, `${slug}.plan.md`)
      const evalFile = join(evalDir, `${slug}.evaluation.md`)
      const resFile = join(evalDir, `${slug}.result.md`)

      const planBody = (await pathExists(planFile)) ? await readTextFile(planFile) : ''
      const evalBody = (await pathExists(evalFile)) ? await readTextFile(evalFile) : ''
      const resBody = (await pathExists(resFile)) ? await readTextFile(resFile) : ''

      let status: 'pending' | 'done' | 'failed' = 'pending'
      let verdict: 'pass' | 'fail' | undefined
      if (resBody) {
        const parsed = parseEvaluationVerdict(resBody)
        if (parsed === 'pass') {
          status = 'done'
          verdict = 'pass'
        } else if (parsed === 'fail') {
          status = 'failed'
          verdict = 'fail'
        }
      }

      taskStates[taskId] = { status, ...(verdict ? { verdict } : {}) }

      const sections = [
        `---`,
        `id: ${taskId}`,
        `covers: []`,
        `depends_on: []`,
        `parallel: false`,
        `status: ${status}`,
        ...(verdict ? [`verdict: ${verdict}`] : []),
        `---`,
        '',
        taskBody.trim(),
      ]
      if (planBody) sections.push('', '## Implementation Steps', '', planBody.trim())
      if (evalBody) sections.push('', '## Acceptance Criteria', '', evalBody.trim())
      sections.push('', '## Tests', '', '<!-- Migrated from v1 — add automated test commands/files -->', '')

      if (!dryRun) {
        await writeTextFile(join(tasksDir, newFileName), sections.join('\n'))
        await ensureDir(join(legacyDir, 'tasks'))
        await rename(join(tasksDir, tf), join(legacyDir, 'tasks', tf))
      }
      migratedTasks++
    }
  }

  // Move legacy plans/ and evaluation/ into _legacy/
  if (!dryRun) {
    for (const dirName of ['plans', 'evaluation']) {
      const p = join(featurePath, dirName)
      if (await pathExists(p)) {
        await ensureDir(legacyDir)
        await rename(p, join(legacyDir, dirName))
      }
    }
  }

  // 3. Create state.json if missing
  if (!(await pathExists(join(featurePath, 'state.json')))) {
    const state = createInitialState(featureName, 'standard')
    state.tasks = taskStates
    const hasReview = await pathExists(join(featurePath, 'code-review.md'))
    const hasSynced = await pathExists(join(featurePath, '.synced'))
    const allPass =
      Object.keys(taskStates).length > 0 &&
      Object.values(taskStates).every((t) => t.verdict === 'pass')

    if (createdSpec || (await pathExists(specPath))) {
      state.approvals.spec = { approved: migratedTasks > 0, by: 'migrated' }
    }
    if (migratedTasks > 0) {
      state.approvals.plan = {
        approved: Object.values(taskStates).some((t) => t.status !== 'pending'),
        by: 'migrated',
      }
    }
    if (hasSynced) {
      state.approvals.review = { approved: true, by: 'migrated' }
      state.phase = 'closed'
    } else if (hasReview) {
      state.phase = 'review'
    } else if (allPass) {
      state.phase = 'review'
    } else if (state.approvals.plan.approved) {
      state.phase = 'build'
    } else if (migratedTasks > 0) {
      state.phase = 'plan'
    }

    if (!dryRun) {
      await writeFeatureState(featurePath, state)
    }
    createdState = true
  }

  return { migratedTasks, createdSpec, createdState }
}

// ─── Template Enumeration (used by scaffoldSdd & upgrade) ───────────

export interface SddTemplateEntry {
  relPath: string
  content: string
}

export function getSddTemplateEntries(
  tools?: string[],
  opts: { legacyAliases?: boolean } = {}
): SddTemplateEntry[] {
  const activeTools = tools && tools.length > 0 ? tools : getAllToolIds()
  const entries: SddTemplateEntry[] = []

  for (const skill of SDD_SKILLS) {
    entries.push({
      relPath: `skills/${skill.dirName}/SKILL.md`,
      content: skill.getContent(),
    })
  }

  entries.push({
    relPath: 'sdd/README.md',
    content: loadTemplate('sdd/README.md'),
  })
  entries.push({
    relPath: 'sdd/_template-feature/idea.md',
    content: loadTemplate('sdd/idea.md'),
  })
  entries.push({
    relPath: 'sdd/_template-feature/spec.md',
    content: loadTemplate('sdd/spec.md'),
  })

  for (const target of getCommandTargets(activeTools)) {
    // Single /sdd router command per enabled tool
    entries.push({
      relPath: `${target.dir}/sdd${target.ext}`,
      content: renderRouterCommand(target.format),
    })

    if (opts.legacyAliases) {
      for (const alias of LEGACY_ALIASES) {
        entries.push({
          relPath: `${target.dir}/${alias.name}${target.ext}`,
          content: renderLegacyAlias(alias, target.format),
        })
      }
    }
  }

  return entries
}

// ─── Scaffold Functions ─────────────────────────────────────────────

export interface SddInitResult {
  createdFiles: string[]
  skippedFiles: string[]
}

export interface ScaffoldSddOptions {
  force?: boolean
  dryRun?: boolean
  tools?: string[]
  onlySkills?: boolean
  legacyAliases?: boolean
}

export async function scaffoldSdd(
  projectRoot: string,
  aiDir: string,
  options: ScaffoldSddOptions
): Promise<SddInitResult> {
  const aiPath = join(projectRoot, aiDir)
  const sddPath = join(aiPath, 'sdd')
  const result: SddInitResult = { createdFiles: [], skippedFiles: [] }

  const force = Boolean(options.force)
  const dryRun = Boolean(options.dryRun)
  const manifest = dryRun ? null : (await readManifest(aiPath)) ?? createEmptyManifest()

  async function writeIfNeeded(relPath: string, content: string): Promise<void> {
    const filePath = join(aiPath, relPath)
    const label = `${aiDir}/${relPath}`

    if (!force && (await pathExists(filePath))) {
      result.skippedFiles.push(label)
      return
    }

    if (dryRun) {
      logger.info(`[DRY RUN] Would create ${label}`)
      result.createdFiles.push(label)
      return
    }

    await writeTextFile(filePath, content)
    if (manifest) {
      recordManifestEntry(manifest, relPath, content)
    }
    result.createdFiles.push(label)
    logger.success(label)
  }

  // 1. 5 focused v2 skills
  for (const skill of SDD_SKILLS) {
    await writeIfNeeded(`skills/${skill.dirName}/SKILL.md`, skill.getContent())
  }

  if (options.onlySkills) {
    if (!dryRun && manifest) {
      await writeManifest(aiPath, manifest)
    }
    return result
  }

  // 2. SDD README + _template-feature
  const templatePath = join(sddPath, '_template-feature')
  await writeIfNeeded('sdd/README.md', loadTemplate('sdd/README.md'))
  await writeIfNeeded('sdd/_template-feature/idea.md', loadTemplate('sdd/idea.md'))
  await writeIfNeeded('sdd/_template-feature/spec.md', loadTemplate('sdd/spec.md'))

  const gkRel = 'sdd/_template-feature/tasks/.gitkeep'
  const gk = join(templatePath, 'tasks', '.gitkeep')
  if (!(await pathExists(gk))) {
    if (dryRun) {
      logger.info(`[DRY RUN] Would create ${aiDir}/${gkRel}`)
    } else {
      await writeTextFile(gk, '')
    }
    result.createdFiles.push(`${aiDir}/${gkRel}`)
  }

  // 3. Single `/sdd` router command per enabled tool (+ optional legacy aliases)
  const activeTools = options.tools && options.tools.length > 0 ? options.tools : getAllToolIds()
  for (const target of getCommandTargets(activeTools)) {
    await writeIfNeeded(`${target.dir}/sdd${target.ext}`, renderRouterCommand(target.format))

    if (options.legacyAliases) {
      for (const alias of LEGACY_ALIASES) {
        await writeIfNeeded(
          `${target.dir}/${alias.name}${target.ext}`,
          renderLegacyAlias(alias, target.format)
        )
      }
    }
  }

  // 4. Append SDD block to AI.md
  const aiMdPath = join(aiPath, 'AI.md')
  if (await pathExists(aiMdPath)) {
    const content = await readTextFile(aiMdPath)
    if (!content.includes('## SDD Toolkit')) {
      if (dryRun) {
        logger.info(`[DRY RUN] Would append SDD block to ${aiDir}/AI.md`)
      } else {
        await writeTextFile(aiMdPath, content + AI_MD_APPEND)
        logger.success(`${aiDir}/AI.md (appended SDD block)`)
      }
      result.createdFiles.push(`${aiDir}/AI.md (appended SDD block)`)
    } else {
      result.skippedFiles.push(`${aiDir}/AI.md (SDD block already present)`)
    }
  }

  if (!dryRun && manifest) {
    await writeManifest(aiPath, manifest)
  }

  return result
}

/**
 * Scaffold SDD v2 in a standalone repository (without `.dotai.json` / `dotai init`).
 * Creates `.ai/sdd/` for feature specs/state and writes the 5 skills + `/sdd` router
 * directly into native tool directories (`.claude/`, `.gemini/`, `.github/`, `.agents/`).
 */
export async function scaffoldSddStandalone(
  projectRoot: string,
  options: ScaffoldSddOptions = {}
): Promise<SddInitResult & { tools: string[] }> {
  const result: SddInitResult = { createdFiles: [], skippedFiles: [] }
  const force = Boolean(options.force)
  const dryRun = Boolean(options.dryRun)
  const targets = await detectStandaloneTools(projectRoot, options.tools)

  async function writeRel(relPath: string, content: string): Promise<void> {
    const filePath = join(projectRoot, relPath)
    if (!force && (await pathExists(filePath))) {
      result.skippedFiles.push(relPath)
      return
    }
    if (dryRun) {
      logger.info(`[DRY RUN] Would create ${relPath}`)
      result.createdFiles.push(relPath)
      return
    }
    await writeTextFile(filePath, content)
    result.createdFiles.push(relPath)
    logger.success(relPath)
  }

  // 1. SDD workspace templates in .ai/sdd/ (no .dotai.json, AI.md, rules, settings, or knowledge)
  await writeRel('.ai/sdd/README.md', loadTemplate('sdd/README.md'))
  await writeRel('.ai/sdd/_template-feature/idea.md', loadTemplate('sdd/idea.md'))
  await writeRel('.ai/sdd/_template-feature/spec.md', loadTemplate('sdd/spec.md'))
  await writeRel('.ai/sdd/_template-feature/tasks/.gitkeep', '')

  // 2. Native skills + single `/sdd` router command per selected tool
  for (const target of targets) {
    for (const skill of SDD_SKILLS) {
      await writeRel(`${target.skillsDir}/${skill.dirName}/SKILL.md`, skill.getContent())
    }

    if (target.commandDir && target.commandExt && target.commandFormat) {
      await writeRel(
        `${target.commandDir}/sdd${target.commandExt}`,
        renderRouterCommand(target.commandFormat, target.skillsDir)
      )

      if (options.legacyAliases) {
        for (const alias of LEGACY_ALIASES) {
          await writeRel(
            `${target.commandDir}/${alias.name}${target.commandExt}`,
            renderLegacyAlias(alias, target.commandFormat, target.skillsDir)
          )
        }
      }
    }
  }

  return {
    ...result,
    tools: targets.map((t) => t.toolId),
  }
}

/**
 * Create a new v2 SDD feature directory with `idea.md`, `spec.md`, `state.json`, and `tasks/`.
 */
export async function createFeature(
  sddPath: string,
  featureName: string,
  aiDir: string,
  opts: { track?: SddTrack; branch?: string; baseBranch?: string } = {}
): Promise<string[]> {
  const templatePath = join(sddPath, '_template-feature')
  const featurePath = join(sddPath, featureName)
  const createdFiles: string[] = []

  await ensureDir(featurePath)
  await ensureDir(join(featurePath, 'tasks'))

  const rawIdeaContent = (await pathExists(join(templatePath, 'idea.md')))
    ? await readTextFile(join(templatePath, 'idea.md'))
    : loadTemplate('sdd/idea.md')

  const rawSpecContent = (await pathExists(join(templatePath, 'spec.md')))
    ? await readTextFile(join(templatePath, 'spec.md'))
    : loadTemplate('sdd/spec.md')

  await writeTextFile(join(featurePath, 'idea.md'), rawIdeaContent)
  createdFiles.push(`${aiDir}/sdd/${featureName}/idea.md`)

  await writeTextFile(join(featurePath, 'spec.md'), rawSpecContent)
  createdFiles.push(`${aiDir}/sdd/${featureName}/spec.md`)

  const initialState = createInitialState(featureName, opts.track || 'standard', {
    branch: opts.branch,
    baseBranch: opts.baseBranch,
  })
  await writeFeatureState(featurePath, initialState)
  createdFiles.push(`${aiDir}/sdd/${featureName}/state.json`)

  await writeTextFile(join(featurePath, 'tasks', '.gitkeep'), '')
  createdFiles.push(`${aiDir}/sdd/${featureName}/tasks/.gitkeep`)

  return createdFiles
}

export function validateFeatureName(name: string): string | null {
  if (!name) return 'Feature name is required'
  if (name.startsWith('_')) return "Feature name cannot start with '_' (reserved for templates/archive)"
  if (name !== name.toLowerCase()) return 'Feature name must be lowercase'
  if (/\s/.test(name)) return 'Feature name cannot contain spaces (use kebab-case)'
  if (/_/.test(name)) return 'Feature name cannot contain underscores (use kebab-case)'
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return 'Feature name must be lowercase kebab-case (e.g., my-feature-name)'
  return null
}

// Re-export rm helper for remove command convenience if needed
export { rm }
