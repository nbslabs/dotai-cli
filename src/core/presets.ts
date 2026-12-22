import { join, resolve, basename } from 'path'
import { readdir, cp } from 'fs/promises'
import { pathExists, ensureDir, readTextFile, writeTextFile, readJsonFile, writeJsonFile } from '../utils/fs'
import { getMcpTargets } from './registry'

export type ParsedPresetSpec =
  | { kind: 'local'; absPath: string; label: string }
  | { kind: 'github'; owner: string; repo: string; subpath: string; ref?: string; label: string }

export interface PresetApplyResult {
  spec: string
  created: string[]
  skipped: string[]
  mergedMcpServers: string[]
}

/**
 * Parse a preset / skill source specifier:
 * - Local path: `./presets/ts`, `../pack`, `/abs/path`, `file:./presets/ts`
 * - GitHub: `github:owner/repo[/subpath][@ref]`
 */
export function parsePresetSpec(spec: string, baseDir: string): ParsedPresetSpec {
  const trimmed = spec.trim()
  if (trimmed.startsWith('github:')) {
    const rest = trimmed.slice('github:'.length)
    const atIdx = rest.lastIndexOf('@')
    const pathPart = atIdx !== -1 ? rest.slice(0, atIdx) : rest
    const ref = atIdx !== -1 ? rest.slice(atIdx + 1) : undefined
    const segments = pathPart.split('/').filter(Boolean)
    if (segments.length < 2) {
      throw new Error(`Invalid GitHub preset "${spec}". Expected github:owner/repo[/subpath][@ref]`)
    }
    const [owner, repo, ...sub] = segments
    return {
      kind: 'github',
      owner,
      repo,
      subpath: sub.join('/'),
      ref,
      label: trimmed,
    }
  }

  const localRaw = trimmed.startsWith('file:') ? trimmed.slice('file:'.length) : trimmed
  return {
    kind: 'local',
    absPath: resolve(baseDir, localRaw),
    label: trimmed,
  }
}

interface GitHubContentItem {
  type: 'file' | 'dir'
  name: string
  path: string
  download_url: string | null
}

async function fetchGitHubTree(
  owner: string,
  repo: string,
  subpath: string,
  ref?: string
): Promise<{ relPath: string; content: string }[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'dotai-cli',
  }
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  }

  const results: { relPath: string; content: string }[] = []

  const walk = async (apiPath: string, relPrefix: string): Promise<void> => {
    const encodedPath = apiPath
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/')
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : ''
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}${query}`

    const res = await fetch(url, { headers })
    if (!res.ok) {
      throw new Error(`GitHub fetch failed (${res.status}) for ${owner}/${repo}/${apiPath}`)
    }

    const body = (await res.json()) as GitHubContentItem | GitHubContentItem[]
    const items = Array.isArray(body) ? body : [body]

    for (const item of items) {
      const nextRel = relPrefix ? `${relPrefix}/${item.name}` : item.name
      if (item.type === 'dir') {
        await walk(item.path, nextRel)
      } else if (item.type === 'file' && item.download_url) {
        const fileRes = await fetch(item.download_url, { headers })
        if (!fileRes.ok) continue
        results.push({ relPath: nextRel, content: await fileRes.text() })
      }
    }
  }

  await walk(subpath, '')
  return results
}

async function readLocalTree(rootDir: string): Promise<{ relPath: string; content: string }[]> {
  const results: { relPath: string; content: string }[] = []

  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const fullPath = join(dir, entry.name)
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await walk(fullPath, rel)
      } else if (entry.isFile()) {
        const content = await readTextFile(fullPath)
        results.push({ relPath: rel, content })
      }
    }
  }

  await walk(rootDir, '')
  return results
}

const PRESET_RESOURCE_DIRS = new Set(['rules', 'skills', 'commands', 'workflows', 'prompts', 'instructions'])

/**
 * Apply a preset/pack into `.ai/` without overwriting existing local customizations (unless force).
 */
export async function applyPreset(
  spec: string,
  projectRoot: string,
  aiPath: string,
  opts: { force?: boolean; dryRun?: boolean; tools?: string[] } = {}
): Promise<PresetApplyResult> {
  const parsed = parsePresetSpec(spec, projectRoot)
  let files: { relPath: string; content: string }[]

  if (parsed.kind === 'local') {
    if (!(await pathExists(parsed.absPath))) {
      throw new Error(`Preset directory not found: ${parsed.absPath}`)
    }
    // Support packs whose resources live at root OR inside `.ai/`
    const nestedAi = join(parsed.absPath, '.ai')
    const base = (await pathExists(nestedAi)) ? nestedAi : parsed.absPath
    files = await readLocalTree(base)
  } else {
    files = await fetchGitHubTree(parsed.owner, parsed.repo, parsed.subpath, parsed.ref)
  }

  const result: PresetApplyResult = {
    spec,
    created: [],
    skipped: [],
    mergedMcpServers: [],
  }

  for (const file of files) {
    const top = file.relPath.split('/')[0]

    // Merge MCP servers from dotai-pack.json or mcp.json
    if (file.relPath === 'dotai-pack.json' || file.relPath === 'mcp.json') {
      try {
        const meta = JSON.parse(file.content) as { mcpServers?: Record<string, unknown> }
        if (meta.mcpServers && opts.tools && opts.tools.length > 0) {
          for (const target of getMcpTargets(opts.tools)) {
            const targetPath = join(aiPath, target.settingsFile)
            const settings: Record<string, unknown> = (await pathExists(targetPath))
              ? await readJsonFile<Record<string, unknown>>(targetPath)
              : { [target.key]: {} }
            const map = ((settings[target.key] as Record<string, unknown>) || {})
            let dirty = false
            for (const [srvName, srvCfg] of Object.entries(meta.mcpServers)) {
              if (!map[srvName] || opts.force) {
                map[srvName] = srvCfg
                dirty = true
                if (!result.mergedMcpServers.includes(srvName)) {
                  result.mergedMcpServers.push(srvName)
                }
              }
            }
            if (dirty && !opts.dryRun) {
              settings[target.key] = map
              await writeJsonFile(targetPath, settings)
            }
          }
        }
      } catch {
        // Ignore malformed pack metadata
      }
      continue
    }

    if (!PRESET_RESOURCE_DIRS.has(top)) continue

    const destPath = join(aiPath, file.relPath)
    if (!opts.force && (await pathExists(destPath))) {
      result.skipped.push(file.relPath)
      continue
    }

    if (!opts.dryRun) {
      await writeTextFile(destPath, file.content)
    }
    result.created.push(file.relPath)
  }

  return result
}

/**
 * Install a single skill package from a local folder or `github:owner/repo/path[@ref]`
 * into `.ai/skills/<skillName>/`.
 */
export async function installSkillFromSource(
  source: string,
  skillName: string,
  projectRoot: string,
  aiPath: string,
  opts: { force?: boolean; dryRun?: boolean } = {}
): Promise<string[]> {
  const parsed = parsePresetSpec(source, projectRoot)
  const destDir = join(aiPath, 'skills', skillName)
  const written: string[] = []

  let files: { relPath: string; content: string }[]
  if (parsed.kind === 'local') {
    if (!(await pathExists(parsed.absPath))) {
      throw new Error(`Skill source not found: ${parsed.absPath}`)
    }
    files = await readLocalTree(parsed.absPath)
  } else {
    files = await fetchGitHubTree(parsed.owner, parsed.repo, parsed.subpath, parsed.ref)
  }

  if (files.length === 0) {
    throw new Error(`No files found in skill source: ${source}`)
  }

  for (const file of files) {
    const targetPath = join(destDir, file.relPath)
    if (!opts.force && (await pathExists(targetPath))) continue
    if (!opts.dryRun) {
      await writeTextFile(targetPath, file.content)
    }
    written.push(`skills/${skillName}/${file.relPath}`)
  }

  return written
}

/**
 * Export `.ai/` rules, skills, commands, and MCP configs into a shareable pack directory.
 */
export async function exportPack(
  aiPath: string,
  outputDir: string,
  meta: { name?: string; description?: string; version?: string } = {}
): Promise<{ outputDir: string; copiedDirs: string[]; mcpCount: number }> {
  const absOut = resolve(outputDir)
  await ensureDir(absOut)

  const copiedDirs: string[] = []
  for (const dir of ['rules', 'skills', 'commands']) {
    const src = join(aiPath, dir)
    if (await pathExists(src)) {
      await cp(src, join(absOut, dir), { recursive: true, force: true })
      copiedDirs.push(dir)
    }
  }

  // Collect MCP servers from settings (excluding dotai-knowledge default)
  const mcpServers: Record<string, unknown> = {}
  const settingsDir = join(aiPath, 'settings')
  if (await pathExists(settingsDir)) {
    const files = (await readdir(settingsDir)).filter((f) => f.endsWith('.json'))
    for (const file of files) {
      try {
        const parsed = await readJsonFile<Record<string, unknown>>(join(settingsDir, file))
        for (const key of ['mcpServers', 'servers']) {
          const map = parsed[key] as Record<string, unknown> | undefined
          if (!map || typeof map !== 'object') continue
          for (const [name, cfg] of Object.entries(map)) {
            if (name === 'dotai-knowledge') continue
            if (!mcpServers[name]) mcpServers[name] = cfg
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  const packManifest = {
    name: meta.name || basename(absOut),
    version: meta.version || '1.0.0',
    description: meta.description || 'Shareable dotai preset pack',
    includes: copiedDirs,
    ...(Object.keys(mcpServers).length > 0 ? { mcpServers } : {}),
  }

  await writeJsonFile(join(absOut, 'dotai-pack.json'), packManifest)
  return { outputDir: absOut, copiedDirs, mcpCount: Object.keys(mcpServers).length }
}
