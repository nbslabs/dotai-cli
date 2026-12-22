import { join } from 'path'
import { pathExists } from '../utils/fs'
import type { CommandFormat } from './registry'

export interface StandaloneToolTarget {
  toolId: string
  skillsDir: string
  commandDir?: string
  commandExt?: string
  commandFormat?: CommandFormat
  globalSupported?: boolean
}

/**
 * Native tool locations used when installing standalone features (UI Annotate, SDD)
 * in a repo or user home directory without `.dotai.json` / `dotai init`.
 */
export const STANDALONE_TOOL_TARGETS: StandaloneToolTarget[] = [
  {
    toolId: 'claude',
    skillsDir: '.claude/skills',
    commandDir: '.claude/commands',
    commandExt: '.md',
    commandFormat: 'claude-md',
    globalSupported: true,
  },
  {
    toolId: 'gemini',
    skillsDir: '.gemini/skills',
    commandDir: '.gemini/commands',
    commandExt: '.toml',
    commandFormat: 'gemini-toml',
    globalSupported: true,
  },
  {
    toolId: 'copilot',
    skillsDir: '.github/skills',
    commandDir: '.github/prompts',
    commandExt: '.prompt.md',
    commandFormat: 'copilot-prompt',
    globalSupported: false,
  },
  {
    toolId: 'antigravity',
    skillsDir: '.agents/skills',
    commandDir: '.agents/workflows',
    commandExt: '.md',
    commandFormat: 'antigravity-md',
    globalSupported: true,
  },
  {
    toolId: 'codex',
    skillsDir: '.codex/skills',
    globalSupported: true,
  },
]

const CORE_PROJECT_TOOLS = ['claude', 'gemini', 'copilot', 'antigravity']
const CORE_GLOBAL_TOOLS = ['claude', 'gemini', 'antigravity']

export function getStandaloneToolTarget(toolId: string): StandaloneToolTarget | undefined {
  return STANDALONE_TOOL_TARGETS.find((t) => t.toolId === toolId)
}

export function getStandaloneToolTargets(
  toolIds: string[],
  opts: { global?: boolean } = {}
): StandaloneToolTarget[] {
  const seen = new Set<string>()
  const out: StandaloneToolTarget[] = []
  for (const id of toolIds) {
    if (seen.has(id)) continue
    const target = getStandaloneToolTarget(id)
    if (!target) continue
    if (opts.global && !target.globalSupported) continue
    seen.add(id)
    out.push(target)
  }
  return out
}

/**
 * Parse comma-separated `--tools` flag and validate against known standalone targets.
 */
export function parseStandaloneToolsFlag(raw?: string): { tools?: string[]; invalid?: string } {
  if (!raw) return {}
  const list = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  for (const id of list) {
    if (!getStandaloneToolTarget(id)) {
      return { invalid: id }
    }
  }
  return { tools: list }
}

/**
 * Detect which AI tools exist in `baseDir` (project root or user home dir).
 * Falls back to core tools when no tool directories exist yet so standalone setup
 * works out of the box in fresh repos.
 */
export async function detectStandaloneTools(
  baseDir: string,
  explicitTools?: string[],
  opts: { global?: boolean } = {}
): Promise<StandaloneToolTarget[]> {
  if (explicitTools && explicitTools.length > 0) {
    return getStandaloneToolTargets(explicitTools, opts)
  }

  const detected: string[] = []

  if ((await pathExists(join(baseDir, '.claude'))) || (!opts.global && (await pathExists(join(baseDir, 'CLAUDE.md'))))) {
    detected.push('claude')
  }
  if ((await pathExists(join(baseDir, '.gemini'))) || (!opts.global && (await pathExists(join(baseDir, 'GEMINI.md'))))) {
    detected.push('gemini')
  }
  if (await pathExists(join(baseDir, '.agents'))) {
    detected.push('antigravity')
  }
  if (
    !opts.global &&
    ((await pathExists(join(baseDir, '.github', 'copilot-instructions.md'))) ||
      (await pathExists(join(baseDir, '.github', 'prompts'))) ||
      (await pathExists(join(baseDir, '.github', 'skills'))))
  ) {
    detected.push('copilot')
  }
  if (await pathExists(join(baseDir, '.codex'))) {
    detected.push('codex')
  }

  const fallback = opts.global ? CORE_GLOBAL_TOOLS : CORE_PROJECT_TOOLS
  return getStandaloneToolTargets(detected.length > 0 ? detected : fallback, opts)
}
