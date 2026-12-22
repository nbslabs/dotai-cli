import { join, resolve } from 'path'
import { readConfig, findProjectRoot, getGlobalRoot, type DotAiConfig } from '../core/config'
import { logger, setLoggerOptions } from './logger'

export interface GlobalFlags {
  json?: boolean
  quiet?: boolean
  cwd?: string
  global?: boolean
}

export interface ProjectContext {
  projectRoot: string
  config: DotAiConfig
  aiDir: string
  aiPath: string
}

/**
 * Apply global logging flags (--json, --quiet) and resolve the starting directory.
 */
export function applyGlobalFlags(argv: GlobalFlags): string {
  setLoggerOptions({
    json: Boolean(argv.json),
    quiet: Boolean(argv.quiet),
  })
  if (argv.global) return getGlobalRoot()
  return argv.cwd ? resolve(argv.cwd) : process.cwd()
}

/**
 * Resolve project root and load `.dotai.json`, failing cleanly to stderr if missing.
 */
export async function loadProjectContext(argv: GlobalFlags): Promise<ProjectContext> {
  const startDir = applyGlobalFlags(argv)
  const projectRoot = argv.global
    ? getGlobalRoot()
    : (await findProjectRoot(startDir)) || startDir
  const config = await readConfig(projectRoot)

  if (!config) {
    const hint = argv.global ? 'Run `dotai init --global` first.' : 'Run `dotai init` first.'
    logger.error(`No .dotai.json found in ${projectRoot}. ${hint}`, 'quick-start')
    process.exit(1)
  }

  const aiDir = config.aiDir || '.ai'
  return {
    projectRoot,
    config,
    aiDir,
    aiPath: join(projectRoot, aiDir),
  }
}

export function withProject<T extends GlobalFlags>(
  commandLabel: string,
  fn: (ctx: ProjectContext, argv: T) => Promise<void>
): (argv: T) => Promise<void> {
  return async (argv: T) => {
    try {
      const ctx = await loadProjectContext(argv)
      await fn(ctx, argv)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error(`${commandLabel} failed: ${message}`)
      process.exit(1)
    }
  }
}

export function validateResourceName(name: string, kind: string): string | null {
  if (!name || !name.trim()) return `${kind} name is required`
  if (name.includes('/') || name.includes('\\') || name.includes('..')) {
    return `${kind} name cannot contain path separators or '..'`
  }
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    return `${kind} name must be lowercase kebab-case (e.g. "my-${kind.toLowerCase()}")`
  }
  return null
}
