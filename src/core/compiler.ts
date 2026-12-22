import { join } from 'path'
import { readdir } from 'fs/promises'
import { pathExists, readTextFile, writeTextFile, sha256 } from '../utils/fs'

export const BUILD_MARKER_MD = '<!-- generated-by: dotai-build -->'
export const BUILD_MARKER_TOML = '# generated-by: dotai-build'

export interface ParsedFrontmatter {
  meta: Record<string, string | boolean | string[]>
  body: string
}

/**
 * Lightweight YAML frontmatter parser supporting strings, booleans, and inline `[a, b]` arrays.
 */
export function parseFrontmatter(content: string): ParsedFrontmatter {
  const normalized = content.replace(/\r\n/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!match) {
    return { meta: {}, body: normalized }
  }

  const meta: Record<string, string | boolean | string[]> = {}
  for (const line of match[1].split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const colonIdx = trimmed.indexOf(':')
    if (colonIdx === -1) continue

    const key = trimmed.slice(0, colonIdx).trim()
    let rawVal = trimmed.slice(colonIdx + 1).trim()

    if (rawVal === 'true') {
      meta[key] = true
    } else if (rawVal === 'false') {
      meta[key] = false
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      meta[key] = rawVal
        .slice(1, -1)
        .split(',')
        .map((item) => item.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    } else {
      rawVal = rawVal.replace(/^["']|["']$/g, '')
      meta[key] = rawVal
    }
  }

  return { meta, body: match[2] }
}

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function escapeTomlMultiline(value: string): string {
  return value.replace(/"""/g, '\\"\\"\\"')
}

function translateArgsPlaceholder(body: string, target: 'gemini' | 'copilot' | 'antigravity', hint?: string): string {
  const trimmed = body.trim()
  switch (target) {
    case 'gemini': {
      const converted = trimmed
        .replace(/\$ARGUMENTS/g, '{{args}}')
        .replace(/\$\{input:[^}]+\}/g, '{{args}}')
      return converted.includes('{{args}}') ? converted : `${converted}\n\n{{args}}`
    }
    case 'copilot': {
      const placeholder = hint ? `\${input:args:${hint}}` : '${input:args}'
      return trimmed
        .replace(/\$ARGUMENTS/g, placeholder)
        .replace(/\{\{args\}\}/g, placeholder)
    }
    case 'antigravity': {
      return trimmed
        .replace(/\{\{args\}\}/g, '$ARGUMENTS')
        .replace(/\$\{input:[^}]+\}/g, '$ARGUMENTS')
    }
  }
}

export interface CompileOptions {
  check?: boolean
  dryRun?: boolean
  force?: boolean
}

export interface CompileEntry {
  source: string
  target: string
  status: 'created' | 'updated' | 'unchanged' | 'stale' | 'skipped-manual'
}

export interface CompileResult {
  entries: CompileEntry[]
  staleCount: number
  changedCount: number
}

function isGeneratedFile(content: string): boolean {
  return content.includes(BUILD_MARKER_MD) || content.includes(BUILD_MARKER_TOML)
}

/**
 * Compile canonical `.ai/commands/*.md` and `.ai/rules/*.md` into native formats
 * for all enabled tools (Gemini .toml, Copilot .prompt.md & .instructions.md,
 * Antigravity workflows, Cursor .mdc).
 */
export async function compileProject(
  aiPath: string,
  tools: string[],
  opts: CompileOptions = {}
): Promise<CompileResult> {
  const entries: CompileEntry[] = []
  const writeOutputs = !opts.check && !opts.dryRun

  async function emit(sourceRel: string, targetRel: string, content: string): Promise<void> {
    const targetPath = join(aiPath, targetRel)
    if (await pathExists(targetPath)) {
      const existing = await readTextFile(targetPath)
      if (sha256(existing.trim()) === sha256(content.trim())) {
        entries.push({ source: sourceRel, target: targetRel, status: 'unchanged' })
        return
      }
      if (!opts.force && !isGeneratedFile(existing)) {
        // Respect hand-edited files unless --force
        entries.push({ source: sourceRel, target: targetRel, status: 'skipped-manual' })
        return
      }
      if (opts.check) {
        entries.push({ source: sourceRel, target: targetRel, status: 'stale' })
        return
      }
      if (writeOutputs) {
        await writeTextFile(targetPath, content)
      }
      entries.push({ source: sourceRel, target: targetRel, status: 'updated' })
      return
    }

    if (opts.check) {
      entries.push({ source: sourceRel, target: targetRel, status: 'stale' })
      return
    }
    if (writeOutputs) {
      await writeTextFile(targetPath, content)
    }
    entries.push({ source: sourceRel, target: targetRel, status: 'created' })
  }

  // ─── 1. Compile canonical commands (.ai/commands/*.md) ───
  const commandsDir = join(aiPath, 'commands')
  if (await pathExists(commandsDir)) {
    const files = (await readdir(commandsDir)).filter((f) => f.endsWith('.md')).sort()

    for (const file of files) {
      const name = file.slice(0, -3)
      const sourceRel = `commands/${file}`
      const raw = await readTextFile(join(commandsDir, file))
      const { meta, body } = parseFrontmatter(raw)

      const allowedTools = Array.isArray(meta.tools) ? meta.tools : null
      const targetsTool = (id: string) =>
        tools.includes(id) && (!allowedTools || allowedTools.includes(id))

      const description =
        (typeof meta.description === 'string' && meta.description) || `${name} command`
      const argsHint =
        (typeof meta.args === 'string' && meta.args) ||
        (typeof meta['argument-hint'] === 'string' && meta['argument-hint']) ||
        undefined

      if (targetsTool('gemini')) {
        const prompt = translateArgsPlaceholder(body, 'gemini', argsHint)
        const toml = `${BUILD_MARKER_TOML}
description = "${escapeTomlString(description)}"
prompt = """
${escapeTomlMultiline(prompt)}
"""
`
        await emit(sourceRel, `commands-gemini/${name}.toml`, toml)
      }

      if (targetsTool('copilot')) {
        const promptBody = translateArgsPlaceholder(body, 'copilot', argsHint)
        const promptMd = `---
mode: agent
description: "${description.replace(/"/g, '\\"')}"
---
${BUILD_MARKER_MD}

${promptBody}
`
        await emit(sourceRel, `prompts/${name}.prompt.md`, promptMd)
      }

      if (targetsTool('antigravity')) {
        const workflowBody = translateArgsPlaceholder(body, 'antigravity', argsHint)
        const workflowMd = `---
description: "${description.replace(/"/g, '\\"')}"
---
${BUILD_MARKER_MD}

${workflowBody}
`
        await emit(sourceRel, `workflows/${name}.md`, workflowMd)
      }
    }
  }

  // ─── 2. Compile canonical rules (.ai/rules/*.md) ───
  const rulesDir = join(aiPath, 'rules')
  if (await pathExists(rulesDir)) {
    const files = (await readdir(rulesDir)).filter((f) => f.endsWith('.md')).sort()

    for (const file of files) {
      const name = file.slice(0, -3)
      const sourceRel = `rules/${file}`
      const raw = await readTextFile(join(rulesDir, file))
      const { meta, body } = parseFrontmatter(raw)

      const description =
        (typeof meta.description === 'string' && meta.description) || `${name} rules`
      const alwaysApply = meta.alwaysApply === true
      const globsRaw = meta.globs ?? meta.applyTo
      const globs = Array.isArray(globsRaw)
        ? globsRaw.join(',')
        : typeof globsRaw === 'string'
          ? globsRaw
          : undefined

      // Copilot instructions (.ai/instructions/<name>.instructions.md)
      if (tools.includes('copilot')) {
        const applyTo = globs || (alwaysApply ? '**' : undefined)
        if (applyTo) {
          const copilotInst = `---
description: "${description.replace(/"/g, '\\"')}"
applyTo: "${applyTo.replace(/"/g, '\\"')}"
---
${BUILD_MARKER_MD}

${body.trim()}
`
          await emit(sourceRel, `instructions/${name}.instructions.md`, copilotInst)
        }
      }

      // Cursor .mdc rules (.ai/rules-cursor/<name>.mdc)
      if (tools.includes('cursor')) {
        const globsLine = globs ? `\nglobs: "${globs.replace(/"/g, '\\"')}"` : ''
        const cursorMdc = `---
description: "${description.replace(/"/g, '\\"')}"${globsLine}
alwaysApply: ${alwaysApply}
---
${BUILD_MARKER_MD}

${body.trim()}
`
        await emit(sourceRel, `rules-cursor/${name}.mdc`, cursorMdc)
      }
    }
  }

  const staleCount = entries.filter((e) => e.status === 'stale').length
  const changedCount = entries.filter((e) => e.status === 'created' || e.status === 'updated').length
  return { entries, staleCount, changedCount }
}
