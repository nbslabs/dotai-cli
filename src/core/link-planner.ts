import { join } from 'path'
import type { DotAiConfig } from './config'
import { resolveTool } from './registry'
import {
  createSymlink,
  removeSymlink,
  verifySymlink,
  type LinkMode,
  type SymlinkResult,
  type SymlinkStatus,
} from './symlink'
import { pathExists } from '../utils/fs'

export interface PlannedLink {
  source: string
  target: string
  relSource: string
  relTarget: string
  required: boolean
  owners: string[]
  description: string
}

export interface AppliedLinkResult {
  link: PlannedLink
  result: SymlinkResult
}

export interface VerifiedLinkResult {
  link: PlannedLink
  status: SymlinkStatus
  sourceExists: boolean
}

/**
 * Build a deduplicated, reference-counted link plan across the given tools.
 * Supports core, optional, customTools, and global (~/.ai/) link mappings.
 */
export function planLinks(
  projectRoot: string,
  config: Pick<DotAiConfig, 'aiDir' | 'tools' | 'customTools' | 'global'>,
  toolIds?: string[]
): PlannedLink[] {
  const aiDir = config.aiDir || '.ai'
  const aiPath = join(projectRoot, aiDir)
  const selected = toolIds ?? config.tools
  const isGlobal = Boolean(config.global)
  const byTarget = new Map<string, PlannedLink>()

  for (const toolId of selected) {
    const tool = resolveTool(toolId, config.customTools)
    if (!tool) continue

    const toolLinks = isGlobal && tool.globalLinks ? tool.globalLinks : tool.links

    for (const link of toolLinks) {
      const existing = byTarget.get(link.target)
      if (existing) {
        if (!existing.owners.includes(toolId)) {
          existing.owners.push(toolId)
        }
        if (link.required) existing.required = true
      } else {
        byTarget.set(link.target, {
          source: join(aiPath, link.source),
          target: join(projectRoot, link.target),
          relSource: `${aiDir}/${link.source}`,
          relTarget: link.target,
          required: link.required,
          owners: [toolId],
          description: link.description,
        })
      }
    }
  }

  return Array.from(byTarget.values())
}

/**
 * Compute targets that are safe to unlink when removing `removingToolIds`.
 * A shared target owned by another remaining configured tool is NOT unlinked.
 */
export function planSafeUnlinks(
  projectRoot: string,
  config: Pick<DotAiConfig, 'aiDir' | 'tools' | 'customTools' | 'global'>,
  removingToolIds: string[],
  remainingToolIds?: string[]
): PlannedLink[] {
  const remaining =
    remainingToolIds ?? config.tools.filter((id) => !removingToolIds.includes(id))
  const remainingTargets = new Set(
    planLinks(projectRoot, config, remaining).map((l) => l.relTarget)
  )
  const candidateLinks = planLinks(projectRoot, config, removingToolIds)
  return candidateLinks.filter((l) => !remainingTargets.has(l.relTarget))
}

export async function applyLinkPlan(
  plan: PlannedLink[],
  opts: {
    force?: boolean
    backup?: boolean
    dryRun?: boolean
    mode?: LinkMode
    sourcesFilter?: string[]
  } = {}
): Promise<AppliedLinkResult[]> {
  const results: AppliedLinkResult[] = []

  for (const link of plan) {
    if (opts.sourcesFilter) {
      const sourceRel = link.relSource.replace(/^[^/]+\//, '')
      if (!opts.sourcesFilter.includes(sourceRel)) continue
    }

    if (!link.required && !(await pathExists(link.source))) {
      continue
    }

    const result = await createSymlink(link.source, link.target, {
      force: opts.force,
      backup: opts.backup,
      dryRun: opts.dryRun,
      mode: opts.mode,
      relSourceLabel: link.relSource,
    })
    results.push({ link, result })
  }

  return results
}

export async function applyUnlinkPlan(
  plan: PlannedLink[],
  opts: { restore?: boolean; dryRun?: boolean; mode?: LinkMode } = {}
): Promise<AppliedLinkResult[]> {
  const results: AppliedLinkResult[] = []

  for (const link of plan) {
    const result = await removeSymlink(link.target, {
      restore: opts.restore,
      dryRun: opts.dryRun,
      expectedSource: link.source,
      mode: opts.mode,
    })
    results.push({ link, result })
  }

  return results
}

export async function verifyLinkPlan(
  plan: PlannedLink[],
  opts: { mode?: LinkMode } = {}
): Promise<VerifiedLinkResult[]> {
  return Promise.all(
    plan.map(async (link) => {
      const [sourceExists, status] = await Promise.all([
        pathExists(link.source),
        verifySymlink(link.target, link.source, { mode: opts.mode }),
      ])
      return { link, status, sourceExists }
    })
  )
}
