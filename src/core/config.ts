import { join, resolve } from 'path'
import { homedir } from 'os'
import { readJsonFile, writeJsonFile, pathExists } from '../utils/fs'
import { VERSION } from '../version'
import type { KnowledgeConfig } from './knowledge/types'
import type { LinkMode } from './symlink'
import type { CustomToolDefinition } from './registry'

import type { RebuildStep } from '../annotate/rebuild'

export interface AnnotateConfig {
  enabled: boolean
  rebuild?: RebuildStep[]
}

export interface SddConfig {
  enabled: boolean
  initializedAt?: string
}

export interface ToolLinkState {
  linked: boolean
  linkedAt?: string
}

export interface DotAiConfig {
  version: string
  scaffoldVersion?: string              // dotai version that last ran init/upgrade
  tools: string[]
  aiDir: string
  gitignore: boolean
  linkMode?: LinkMode                   // 'auto' (default) | 'symlink' | 'copy'
  global?: boolean                      // true when initialized in ~/.ai/
  extends?: string[]                    // shareable presets/packs (local path or github:owner/repo[/path][@ref])
  packages?: string[]                   // monorepo sub-packages initialized with dotai
  customTools?: CustomToolDefinition[]  // user-defined custom AI tool definitions
  links: Record<string, ToolLinkState>
  knowledge?: KnowledgeConfig
  sdd?: SddConfig
  annotate?: AnnotateConfig
}

const CONFIG_FILE = '.dotai.json'

export function getGlobalRoot(): string {
  return resolve(process.env.DOTAI_HOME || homedir())
}

export function getConfigPath(projectRoot: string): string {
  return join(projectRoot, CONFIG_FILE)
}

export async function readConfig(projectRoot: string): Promise<DotAiConfig | null> {
  const configPath = getConfigPath(projectRoot)
  try {
    return await readJsonFile<DotAiConfig>(configPath)
  } catch {
    return null
  }
}

export async function writeConfig(projectRoot: string, config: DotAiConfig): Promise<void> {
  const configPath = getConfigPath(projectRoot)
  await writeJsonFile(configPath, config)
}

export function createDefaultConfig(tools: string[], aiDir = '.ai', linkMode: LinkMode = 'auto'): DotAiConfig {
  const links: Record<string, ToolLinkState> = {}
  for (const tool of tools) {
    links[tool] = { linked: false }
  }
  return {
    version: VERSION,
    tools,
    aiDir,
    gitignore: true,
    linkMode,
    links,
  }
}

export function markToolLinked(config: DotAiConfig, toolId: string): void {
  config.links[toolId] = {
    linked: true,
    linkedAt: new Date().toISOString(),
  }
}

export function markToolUnlinked(config: DotAiConfig, toolId: string): void {
  config.links[toolId] = {
    linked: false,
  }
}

export async function findProjectRoot(startDir?: string): Promise<string | null> {
  const initial = resolve(startDir || process.cwd())
  let dir = initial
  let gitRoot: string | null = null

  while (true) {
    if (await pathExists(join(dir, CONFIG_FILE))) {
      return dir
    }

    if (!gitRoot && (await pathExists(join(dir, '.git')))) {
      gitRoot = dir
    }

    const parent = resolve(dir, '..')
    if (parent === dir) {
      break
    }
    dir = parent
  }

  return gitRoot ?? initial
}

export function getKnowledgeConfig(config: DotAiConfig): KnowledgeConfig {
  return config.knowledge ?? { enabled: false }
}

export function getSddConfig(config: DotAiConfig): SddConfig {
  return config.sdd ?? { enabled: false }
}

export function getAnnotateConfig(config: DotAiConfig): AnnotateConfig {
  return config.annotate ?? { enabled: false }
}
