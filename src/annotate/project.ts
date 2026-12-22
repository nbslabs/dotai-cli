import { join } from 'path'
import { rm } from 'fs/promises'
import { writeConfig, getAnnotateConfig, type DotAiConfig } from '../core/config'
import { loadTemplate } from '../core/templates'
import { compileProject } from '../core/compiler'
import { planLinks, applyLinkPlan } from '../core/link-planner'
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  recordManifestEntry,
} from '../core/manifest'
import { pathExists, writeTextFile, readJsonFile } from '../utils/fs'
import {
  STANDALONE_TOOL_TARGETS,
  detectStandaloneTools,
  type StandaloneToolTarget,
} from '../core/standalone'
import type { CommandFormat } from '../core/registry'
import type { RebuildStep } from './rebuild'

export const ANNOTATE_SKILL_REL = 'skills/ui-annotate/SKILL.md'
export const ANNOTATE_CMD_REL = 'commands/ui-annotate.md'

export function getAnnotateTemplateEntries(): { relPath: string; content: string }[] {
  return [
    { relPath: ANNOTATE_SKILL_REL, content: loadTemplate('annotate/SKILL.md') },
    { relPath: ANNOTATE_CMD_REL, content: loadTemplate('annotate/ui-annotate.command.md') },
  ]
}

export interface EnableAnnotateResult {
  createdFiles: string[]
  importedRebuild: boolean
  compiledCount: number
}

/**
 * Enable UI Annotate in a dotai project:
 * - Writes `.ai/skills/ui-annotate/SKILL.md` and `.ai/commands/ui-annotate.md`
 * - Records hashes in `.ai/.dotai-manifest.json`
 * - Imports `.ui-annotate.json` `rebuild` steps into `.dotai.json` if present
 * - Compiles `/ui-annotate` to all enabled tools via `dotai build`
 * - Refreshes tool links via `LinkPlanner`
 */
export async function enableAnnotateInProject(
  projectRoot: string,
  config: DotAiConfig,
  opts: { force?: boolean } = {}
): Promise<EnableAnnotateResult> {
  const aiDir = config.aiDir || '.ai'
  const aiPath = join(projectRoot, aiDir)
  const manifest = (await readManifest(aiPath)) ?? createEmptyManifest()
  const createdFiles: string[] = []

  for (const entry of getAnnotateTemplateEntries()) {
    const filePath = join(aiPath, entry.relPath)
    if (opts.force || !(await pathExists(filePath))) {
      await writeTextFile(filePath, entry.content)
      recordManifestEntry(manifest, entry.relPath, entry.content)
      createdFiles.push(`${aiDir}/${entry.relPath}`)
    }
  }
  await writeManifest(aiPath, manifest)

  // Import .ui-annotate.json -> config.annotate.rebuild if present and not already set
  const currentAnnotate = getAnnotateConfig(config)
  let rebuild: RebuildStep[] | undefined = currentAnnotate.rebuild
  let importedRebuild = false

  const legacyCfgPath = join(projectRoot, '.ui-annotate.json')
  if ((!rebuild || rebuild.length === 0) && (await pathExists(legacyCfgPath))) {
    try {
      const legacy = await readJsonFile<{ rebuild?: RebuildStep[] }>(legacyCfgPath)
      if (Array.isArray(legacy.rebuild) && legacy.rebuild.length > 0) {
        rebuild = legacy.rebuild
        importedRebuild = true
      }
    } catch {
      // Ignore malformed legacy config
    }
  }

  config.annotate = {
    enabled: true,
    ...(rebuild && rebuild.length > 0 ? { rebuild } : {}),
  }
  await writeConfig(projectRoot, config)

  // Compile canonical command to Gemini/Copilot/Antigravity & refresh links
  const compiled = await compileProject(aiPath, config.tools)
  const plan = planLinks(projectRoot, config)
  await applyLinkPlan(plan, {
    force: false,
    mode: config.linkMode || 'auto',
    sourcesFilter: ['skills', 'commands', 'commands-gemini', 'prompts', 'workflows'],
  })

  return {
    createdFiles,
    importedRebuild,
    compiledCount: compiled.changedCount,
  }
}

/**
 * Disable UI Annotate in a dotai project (`dotai annotate --off`):
 * Removes the skill and command files (canonical + compiled) and marks `annotate.enabled = false`.
 */
export async function disableAnnotateInProject(
  projectRoot: string,
  config: DotAiConfig
): Promise<string[]> {
  const aiDir = config.aiDir || '.ai'
  const aiPath = join(projectRoot, aiDir)
  const removed: string[] = []

  const targets = [
    'skills/ui-annotate',
    'commands/ui-annotate.md',
    'commands-gemini/ui-annotate.toml',
    'prompts/ui-annotate.prompt.md',
    'workflows/ui-annotate.md',
  ]

  for (const rel of targets) {
    const full = join(aiPath, rel)
    if (await pathExists(full)) {
      await rm(full, { recursive: true, force: true })
      removed.push(`${aiDir}/${rel}`)
    }
  }

  const manifest = await readManifest(aiPath)
  if (manifest) {
    delete manifest.files[ANNOTATE_SKILL_REL]
    delete manifest.files[ANNOTATE_CMD_REL]
    await writeManifest(aiPath, manifest)
  }

  config.annotate = {
    ...getAnnotateConfig(config),
    enabled: false,
  }
  await writeConfig(projectRoot, config)

  return removed
}

/**
 * Check if UI Annotate project files are already installed and enabled.
 */
export async function isAnnotateEnabledInProject(
  projectRoot: string,
  config: DotAiConfig
): Promise<boolean> {
  if (!config.annotate?.enabled) return false
  const aiPath = join(projectRoot, config.aiDir || '.ai')
  return (
    (await pathExists(join(aiPath, ANNOTATE_SKILL_REL))) &&
    (await pathExists(join(aiPath, ANNOTATE_CMD_REL)))
  )
}

// ─── Standalone Mode (without `dotai init` / `.dotai.json`) ─────────

function renderStandaloneAnnotateCommand(format: CommandFormat, skillPath: string): string {
  const desc = 'Connect this agent session to the UI Annotate Chrome extension (stop | status | <session name>)'
  switch (format) {
    case 'claude-md':
      return `---
description: ${desc}
args: "[<session name> | stop | status]"
---

# /ui-annotate

Read and follow the skill at \`${skillPath}\`.

Arguments: $ARGUMENTS
`
    case 'gemini-toml':
      return `description = "${desc}"
prompt = """
Read and follow the skill at ${skillPath}.

Arguments: {{args}}
"""
`
    case 'copilot-prompt':
      return `---
mode: agent
description: ${desc}
---

Read and follow the skill at \`${skillPath}\`.

Arguments: \${input:args:[<session name> | stop | status]}
`
    case 'antigravity-md':
      return `---
description: ${desc}
---

# /ui-annotate

Read and follow the skill at \`${skillPath}\`.

Arguments: $ARGUMENTS
`
  }
}

export interface StandaloneAnnotateResult {
  createdFiles: string[]
  tools: string[]
}

/**
 * Install UI Annotate skill and `/ui-annotate` command directly into native tool
 * directories (`.claude/`, `.gemini/`, `.github/`, `.agents/`) without needing
 * `.dotai.json` or `dotai init`. Works both per-project and with `--global` (`~/`).
 */
export async function enableAnnotateStandalone(
  baseDir: string,
  opts: { tools?: string[]; force?: boolean; global?: boolean } = {}
): Promise<StandaloneAnnotateResult> {
  const targets: StandaloneToolTarget[] = await detectStandaloneTools(baseDir, opts.tools, {
    global: opts.global,
  })
  const skillContent = loadTemplate('annotate/SKILL.md')
  const createdFiles: string[] = []
  const prefix = opts.global ? '~/' : ''

  for (const target of targets) {
    const skillRel = `${target.skillsDir}/ui-annotate/SKILL.md`
    const skillFull = join(baseDir, skillRel)
    if (opts.force || !(await pathExists(skillFull))) {
      await writeTextFile(skillFull, skillContent)
      createdFiles.push(`${prefix}${skillRel}`)
    }

    if (target.commandDir && target.commandExt && target.commandFormat) {
      const cmdRel = `${target.commandDir}/ui-annotate${target.commandExt}`
      const cmdFull = join(baseDir, cmdRel)
      if (opts.force || !(await pathExists(cmdFull))) {
        const refPath = opts.global ? `~/${skillRel}` : skillRel
        await writeTextFile(cmdFull, renderStandaloneAnnotateCommand(target.commandFormat, refPath))
        createdFiles.push(`${prefix}${cmdRel}`)
      }
    }
  }

  return {
    createdFiles,
    tools: targets.map((t) => t.toolId),
  }
}

/**
 * Check whether UI Annotate is installed in standalone mode (any native tool dir).
 */
export async function isAnnotateEnabledStandalone(
  baseDir: string,
  opts: { global?: boolean } = {}
): Promise<boolean> {
  for (const target of STANDALONE_TOOL_TARGETS) {
    if (opts.global && !target.globalSupported) continue
    if (await pathExists(join(baseDir, target.skillsDir, 'ui-annotate', 'SKILL.md'))) {
      return true
    }
  }
  return false
}

/**
 * Remove standalone UI Annotate skill & `/ui-annotate` command files from native tool dirs.
 */
export async function disableAnnotateStandalone(
  baseDir: string,
  opts: { global?: boolean } = {}
): Promise<string[]> {
  const removed: string[] = []
  const prefix = opts.global ? '~/' : ''

  for (const target of STANDALONE_TOOL_TARGETS) {
    if (opts.global && !target.globalSupported) continue

    const skillDirRel = `${target.skillsDir}/ui-annotate`
    const skillDirFull = join(baseDir, skillDirRel)
    if (await pathExists(skillDirFull)) {
      await rm(skillDirFull, { recursive: true, force: true })
      removed.push(`${prefix}${skillDirRel}`)
    }

    if (target.commandDir && target.commandExt) {
      const cmdRel = `${target.commandDir}/ui-annotate${target.commandExt}`
      const cmdFull = join(baseDir, cmdRel)
      if (await pathExists(cmdFull)) {
        await rm(cmdFull, { recursive: true, force: true })
        removed.push(`${prefix}${cmdRel}`)
      }
    }
  }

  return removed
}
