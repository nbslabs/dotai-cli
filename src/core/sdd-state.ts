import { join } from 'path'
import { readdir } from 'fs/promises'
import { pathExists, readJsonFile, writeJsonFile, readTextFile } from '../utils/fs'
import { parseFrontmatter } from './compiler'

export type SddTrack = 'quick' | 'standard' | 'strict'
export type SddGate = 'spec' | 'plan' | 'review'
export type SddPhaseId = 'specify' | 'plan' | 'build' | 'review' | 'close' | 'closed'

export interface SddApproval {
  approved: boolean
  by?: string
  at?: string
  note?: string
}

export interface SddTaskState {
  status: 'pending' | 'in_progress' | 'done' | 'failed'
  verdict?: 'pass' | 'fail'
  commit?: string
  retries?: number
}

export interface SddFeatureState {
  version: 2
  feature: string
  track: SddTrack
  phase: SddPhaseId
  branch?: string
  baseBranch?: string
  createdAt: string
  updatedAt: string
  approvals: {
    spec: SddApproval
    plan: SddApproval
    review: SddApproval
  }
  tasks: Record<string, SddTaskState>
}

export interface SddValidationIssue {
  code: string
  severity: 'error' | 'warning'
  message: string
  file?: string
}

export interface SddValidationResult {
  feature: string
  valid: boolean
  requirements: string[]
  taskIds: string[]
  issues: SddValidationIssue[]
}

const STATE_FILE = 'state.json'

export function getStatePath(featurePath: string): string {
  return join(featurePath, STATE_FILE)
}

export function createInitialState(
  feature: string,
  track: SddTrack = 'standard',
  opts: { branch?: string; baseBranch?: string } = {}
): SddFeatureState {
  const now = new Date().toISOString()
  return {
    version: 2,
    feature,
    track,
    phase: 'specify',
    ...(opts.branch ? { branch: opts.branch } : {}),
    ...(opts.baseBranch ? { baseBranch: opts.baseBranch } : {}),
    createdAt: now,
    updatedAt: now,
    approvals: {
      spec: { approved: false },
      plan: { approved: false },
      review: { approved: false },
    },
    tasks: {},
  }
}

export async function readFeatureState(featurePath: string): Promise<SddFeatureState | null> {
  const p = getStatePath(featurePath)
  if (!(await pathExists(p))) return null
  try {
    return await readJsonFile<SddFeatureState>(p)
  } catch {
    return null
  }
}

export async function writeFeatureState(featurePath: string, state: SddFeatureState): Promise<void> {
  state.updatedAt = new Date().toISOString()
  await writeJsonFile(getStatePath(featurePath), state)
}

/**
 * Record human approval for a gate in `state.json` and advance phase if appropriate.
 */
export function recordGateApproval(
  state: SddFeatureState,
  gate: SddGate,
  by: string,
  note?: string
): SddFeatureState {
  state.approvals[gate] = {
    approved: true,
    by,
    at: new Date().toISOString(),
    ...(note ? { note } : {}),
  }

  // Advance phase automatically when approving the gate that unlocks the next phase
  if (gate === 'spec' && state.phase === 'specify') {
    state.phase = state.track === 'quick' ? 'build' : 'plan'
  } else if (gate === 'plan' && state.phase === 'plan') {
    state.phase = 'build'
  } else if (gate === 'review' && state.phase === 'review') {
    state.phase = 'close'
  }

  return state
}

/**
 * Extract unique `REQ-###` requirement IDs from `spec.md` (or legacy `requirements.md`).
 */
export function extractRequirementIds(content: string): string[] {
  const matches = content.match(/\bREQ-\d+\b/g) || []
  return Array.from(new Set(matches)).sort()
}

export interface ParsedTaskFile {
  file: string
  id: string
  covers: string[]
  dependsOn: string[]
  parallel: boolean
  status?: string
  verdict?: 'pass' | 'fail'
  commit?: string
  hasCriteria: boolean
  hasTests: boolean
}

/**
 * Read and parse all single-file v2 tasks (`tasks/*.md`) in a feature directory.
 */
export async function readFeatureTasks(featurePath: string): Promise<ParsedTaskFile[]> {
  const tasksDir = join(featurePath, 'tasks')
  if (!(await pathExists(tasksDir))) return []

  const entries = (await readdir(tasksDir))
    .filter((f) => f.endsWith('.md'))
    .sort()

  const tasks: ParsedTaskFile[] = []

  for (const file of entries) {
    const raw = await readTextFile(join(tasksDir, file))
    const { meta, body } = parseFrontmatter(raw)

    // Derive task ID from frontmatter `id` or filename prefix (e.g. `01_auth.md` -> `T01`)
    let id = typeof meta.id === 'string' && meta.id.trim() ? meta.id.trim() : ''
    if (!id) {
      const m = file.match(/^(\d+)/)
      id = m ? `T${m[1].padStart(2, '0')}` : file.replace(/\.task\.md$|\.md$/, '')
    }

    const coversRaw = meta.covers
    const covers: string[] = Array.isArray(coversRaw)
      ? coversRaw
      : typeof coversRaw === 'string' && coversRaw
        ? coversRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : Array.from(new Set(body.match(/\bREQ-\d+\b/g) || []))

    const depsRaw = meta.depends_on ?? meta.dependsOn
    const dependsOn: string[] = Array.isArray(depsRaw)
      ? depsRaw
      : typeof depsRaw === 'string' && depsRaw && depsRaw.toLowerCase() !== 'none'
        ? depsRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : []

    const verdictRaw = typeof meta.verdict === 'string' ? meta.verdict.toLowerCase() : undefined
    const verdict = verdictRaw === 'pass' || verdictRaw === 'fail' ? verdictRaw : undefined

    const hasCriteria = /##\s*(acceptance\s+criteria|definition\s+of\s+done)/i.test(body)
    const hasTests = /##\s*tests?\b/i.test(body)

    tasks.push({
      file,
      id,
      covers,
      dependsOn,
      parallel: meta.parallel === true,
      status: typeof meta.status === 'string' ? meta.status : undefined,
      verdict,
      commit: typeof meta.commit === 'string' ? meta.commit : undefined,
      hasCriteria,
      hasTests,
    })
  }

  return tasks
}

/**
 * Detect cycles in task dependency graph using DFS. Returns list of cycle descriptions.
 */
function findDependencyCycles(tasks: ParsedTaskFile[]): string[] {
  const adj = new Map<string, string[]>()
  for (const t of tasks) adj.set(t.id, t.dependsOn)

  const state = new Map<string, 0 | 1 | 2>() // 0=unvisited, 1=visiting, 2=visited
  const cycles: string[] = []

  const dfs = (node: string, stack: string[]) => {
    state.set(node, 1)
    for (const dep of adj.get(node) || []) {
      const depState = state.get(dep) || 0
      if (depState === 1) {
        const start = stack.indexOf(dep)
        const cycle = [...stack.slice(start), dep].join(' → ')
        cycles.push(cycle)
      } else if (depState === 0 && adj.has(dep)) {
        dfs(dep, [...stack, dep])
      }
    }
    state.set(node, 2)
  }

  for (const t of tasks) {
    if (!state.get(t.id)) {
      dfs(t.id, [t.id])
    }
  }

  return cycles
}

/**
 * Deterministically validate an SDD feature:
 * - state.json exists & valid
 * - Every REQ-### in spec.md is covered by at least one task
 * - Every task has acceptance criteria and test plan
 * - No missing or cyclic task dependencies
 * - No duplicate task IDs
 */
export async function validateSddFeature(featurePath: string, featureName: string): Promise<SddValidationResult> {
  const issues: SddValidationIssue[] = []
  const state = await readFeatureState(featurePath)

  if (!state) {
    issues.push({
      code: 'missing-state',
      severity: 'warning',
      message: 'state.json not found (legacy v1 feature — run `dotai sdd migrate`)',
      file: 'state.json',
    })
  }

  // Read spec.md (or legacy requirements.md)
  let requirements: string[] = []
  const specPath = join(featurePath, 'spec.md')
  const legacyReqPath = join(featurePath, 'requirements.md')
  const activeSpecPath = (await pathExists(specPath))
    ? specPath
    : (await pathExists(legacyReqPath))
      ? legacyReqPath
      : null

  if (activeSpecPath) {
    const specContent = await readTextFile(activeSpecPath)
    const isPlaceholder =
      specContent.includes('<!-- placeholder: spec-not-generated -->') ||
      specContent.includes('This file is generated by the Requirements Agent')
    requirements = isPlaceholder ? [] : extractRequirementIds(specContent)
    if (!isPlaceholder && requirements.length === 0) {
      issues.push({
        code: 'no-req-ids',
        severity: 'error',
        message: 'Specification has no numbered requirement IDs (expected REQ-001, REQ-002, ...)',
        file: activeSpecPath === specPath ? 'spec.md' : 'requirements.md',
      })
    }
  }

  const tasks = await readFeatureTasks(featurePath)
  const taskIdSet = new Set<string>()
  const coveredReqs = new Set<string>()

  for (const task of tasks) {
    if (taskIdSet.has(task.id)) {
      issues.push({
        code: 'duplicate-task-id',
        severity: 'error',
        message: `Duplicate task ID '${task.id}'`,
        file: `tasks/${task.file}`,
      })
    }
    taskIdSet.add(task.id)

    for (const r of task.covers) coveredReqs.add(r)

    if (!task.hasCriteria) {
      issues.push({
        code: 'missing-criteria',
        severity: 'error',
        message: `Task ${task.id} (${task.file}) is missing an Acceptance Criteria section`,
        file: `tasks/${task.file}`,
      })
    }

    if (!task.hasTests) {
      issues.push({
        code: 'missing-tests',
        severity: 'error',
        message: `Task ${task.id} (${task.file}) is missing a Tests section`,
        file: `tasks/${task.file}`,
      })
    }
  }

  // Check unknown dependencies
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (!taskIdSet.has(dep)) {
        issues.push({
          code: 'unknown-dependency',
          severity: 'error',
          message: `Task ${task.id} depends on unknown task '${dep}'`,
          file: `tasks/${task.file}`,
        })
      }
    }
  }

  // Check dependency cycles
  for (const cycle of findDependencyCycles(tasks)) {
    issues.push({
      code: 'dependency-cycle',
      severity: 'error',
      message: `Circular task dependency detected: ${cycle}`,
    })
  }

  // Check REQ coverage (only once tasks exist)
  if (tasks.length > 0 && requirements.length > 0) {
    for (const req of requirements) {
      if (!coveredReqs.has(req)) {
        issues.push({
          code: 'uncovered-requirement',
          severity: 'error',
          message: `Requirement ${req} is not covered by any task in tasks/`,
          file: 'spec.md',
        })
      }
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error')
  return {
    feature: featureName,
    valid: !hasErrors,
    requirements,
    taskIds: tasks.map((t) => t.id),
    issues,
  }
}
