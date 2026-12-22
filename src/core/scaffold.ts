import { join } from 'path'
import { ensureDir, writeTextFile, pathExists, readTextFile, isSymbolicLink } from '../utils/fs'
import { logger } from '../utils/logger'
import { loadTemplate } from './templates'
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  recordManifestEntry,
} from './manifest'
import { getCommandTargets } from './registry'

const EXISTING_INSTRUCTION_FILES = [
  { path: 'CLAUDE.md', tool: 'Claude Code' },
  { path: 'GEMINI.md', tool: 'Gemini CLI' },
  { path: 'AGENTS.md', tool: 'AGENTS.md' },
  { path: '.github/copilot-instructions.md', tool: 'GitHub Copilot' },
]

/**
 * Check for existing real tool instruction files (skipping symlinks) and collect their content.
 */
export async function collectExistingInstructions(projectRoot: string): Promise<string> {
  const parts: string[] = []
  const seenContent = new Set<string>()

  for (const file of EXISTING_INSTRUCTION_FILES) {
    const filePath = join(projectRoot, file.path)
    if (!(await pathExists(filePath))) continue
    // Skip symlinks (likely already managed by dotai)
    if (await isSymbolicLink(filePath)) continue

    const content = (await readTextFile(filePath)).trim()
    if (content && !seenContent.has(content)) {
      seenContent.add(content)
      parts.push(`<!-- Imported from existing ${file.path} (${file.tool}) -->\n${content}`)
      logger.dim(`  Found existing ${file.path} — merging into AI.md`)
    }
  }

  return parts.join('\n\n---\n\n')
}

export interface ScaffoldOptions {
  projectName: string
  projectDescription: string
  aiDir: string
  tools: string[]
  existingContent?: string
  dryRun?: boolean
}

export interface TemplateFile {
  relPath: string          // relative to .ai/
  templateName: string     // template identifier
  toolSpecific?: string[]  // only create if one of these tools is enabled
}

export interface TemplateVars {
  projectName: string
  projectDescription: string
  projectRoot?: string
}

const DEFAULT_MCP_SERVER = {
  command: 'npx',
  args: ['-y', '@nbslabs/dotai', 'knowledge', 'serve', '--stdio'],
}

/**
 * Generate template content cleanly using externalized template files and JSON.stringify
 * for JSON settings (guaranteed valid JSON on all platforms, portable across teammates).
 */
export function getTemplateContent(templateName: string, vars: TemplateVars): string {
  switch (templateName) {
    case 'AI.md':
      return loadTemplate('AI.md', {
        projectName: vars.projectName || 'MyProject',
        projectDescription:
          vars.projectDescription ||
          '<!-- Briefly describe what this project does and its primary purpose -->',
      })
    case 'DOTAI.md':
      return loadTemplate('DOTAI.md')
    case 'general.md':
      return loadTemplate('rules/general.md')
    case 'security.md':
      return loadTemplate('rules/security.md')
    case 'testing.md':
      return loadTemplate('rules/testing.md')
    case 'dotai-knowledge.md':
      return loadTemplate('rules/dotai-knowledge.md')
    case 'settings-claude.json':
      return (
        JSON.stringify(
          {
            permissions: {
              allow: [],
              deny: [],
            },
          },
          null,
          2
        ) + '\n'
      )
    case 'settings-claude-mcp.json':
      return (
        JSON.stringify(
          {
            mcpServers: {
              'dotai-knowledge': DEFAULT_MCP_SERVER,
            },
          },
          null,
          2
        ) + '\n'
      )
    case 'settings-gemini.json':
      return (
        JSON.stringify(
          {
            mcpServers: {
              'dotai-knowledge': DEFAULT_MCP_SERVER,
            },
          },
          null,
          2
        ) + '\n'
      )
    case 'settings-copilot-mcp.json':
      return (
        JSON.stringify(
          {
            servers: {
              'dotai-knowledge': DEFAULT_MCP_SERVER,
            },
          },
          null,
          2
        ) + '\n'
      )
    case 'aiignore':
      return loadTemplate('ignore/.aiignore')
    case 'review.md':
      return loadTemplate('commands/review.md')
    case 'deploy.md':
      return loadTemplate('commands/deploy.md')
    case 'remember.md':
      return loadTemplate('commands/remember.md')
    case 'git-stage-commit.md':
      return loadTemplate('commands/git-stage-commit.md')
    case 'review.toml':
      return loadTemplate('commands-gemini/review.toml')
    case 'deploy.toml':
      return loadTemplate('commands-gemini/deploy.toml')
    case 'remember.toml':
      return loadTemplate('commands-gemini/remember.toml')
    case 'git-stage-commit.toml':
      return loadTemplate('commands-gemini/git-stage-commit.toml')
    case 'example-prompt.md':
      return loadTemplate('prompts/example.prompt.md')
    case 'remember-prompt.md':
      return loadTemplate('prompts/remember.prompt.md')
    case 'git-stage-commit-prompt.md':
      return loadTemplate('prompts/git-stage-commit.prompt.md')
    case 'backend-instructions.md':
      return loadTemplate('instructions/backend.instructions.md')
    case 'example-workflow.md':
      return loadTemplate('workflows/example.md')
    case 'remember-workflow.md':
      return loadTemplate('workflows/remember.md')
    case 'git-stage-commit-workflow.md':
      return loadTemplate('workflows/git-stage-commit.md')
    case 'knowledge-index.md':
      return loadTemplate('knowledge/INDEX.md')
    case 'knowledge-patterns.md':
      return loadTemplate('knowledge/patterns.md')
    case 'knowledge-gotchas.md':
      return loadTemplate('knowledge/gotchas.md')
    case 'knowledge-changelog.md':
      return loadTemplate('knowledge/changelog.md')
    case 'knowledge-scan-skill.md':
      return loadTemplate('knowledge/knowledge-scan-skill.md')
    case 'learn.md':
      return loadTemplate('knowledge/learn.md')
    case 'learn.toml':
      return loadTemplate('knowledge/learn.toml')
    case 'learn-workflow.md':
      return loadTemplate('knowledge/learn-workflow.md')
    case 'learn.prompt.md':
      return loadTemplate('knowledge/learn.prompt.md')
    default:
      return ''
  }
}

/**
 * Single source of truth for knowledge skeleton templates (used by scaffold, knowledge init, and upgrade).
 */
export function getKnowledgeSkeletonFiles(): TemplateFile[] {
  return [
    { relPath: 'knowledge/INDEX.md', templateName: 'knowledge-index.md' },
    { relPath: 'knowledge/patterns.md', templateName: 'knowledge-patterns.md' },
    { relPath: 'knowledge/gotchas.md', templateName: 'knowledge-gotchas.md' },
    { relPath: 'knowledge/changelog.md', templateName: 'knowledge-changelog.md' },
  ]
}

/**
 * Single source of truth for `/learn` deep-scan command templates across enabled tools.
 */
export function getKnowledgeInitFiles(tools: string[]): TemplateFile[] {
  const files: TemplateFile[] = [
    { relPath: 'skills/knowledge-scan-skill/SKILL.md', templateName: 'knowledge-scan-skill.md' },
  ]

  const formatToTemplate: Record<string, string> = {
    'claude-md': 'learn.md',
    'gemini-toml': 'learn.toml',
    'antigravity-md': 'learn-workflow.md',
    'copilot-prompt': 'learn.prompt.md',
  }

  for (const target of getCommandTargets(tools)) {
    const templateName = formatToTemplate[target.format]
    if (templateName) {
      files.push({
        relPath: `${target.dir}/learn${target.ext}`,
        templateName,
        toolSpecific: [target.toolId],
      })
    }
  }

  return files
}

/**
 * Return the full list of scaffold template file definitions for the given enabled tools.
 */
export function getScaffoldTemplateFiles(tools: string[]): TemplateFile[] {
  const files: TemplateFile[] = [
    { relPath: 'AI.md', templateName: 'AI.md' },
    { relPath: 'DOTAI.md', templateName: 'DOTAI.md' },
    { relPath: 'rules/general.md', templateName: 'general.md' },
    { relPath: 'rules/security.md', templateName: 'security.md' },
    { relPath: 'rules/testing.md', templateName: 'testing.md' },
    { relPath: 'rules/dotai-knowledge.md', templateName: 'dotai-knowledge.md' },
    { relPath: 'commands/review.md', templateName: 'review.md', toolSpecific: ['claude'] },
    { relPath: 'commands/deploy.md', templateName: 'deploy.md', toolSpecific: ['claude'] },
    { relPath: 'commands/remember.md', templateName: 'remember.md', toolSpecific: ['claude'] },
    { relPath: 'commands/git-stage-commit.md', templateName: 'git-stage-commit.md', toolSpecific: ['claude'] },
    { relPath: 'commands-gemini/review.toml', templateName: 'review.toml', toolSpecific: ['gemini'] },
    { relPath: 'commands-gemini/deploy.toml', templateName: 'deploy.toml', toolSpecific: ['gemini'] },
    { relPath: 'commands-gemini/remember.toml', templateName: 'remember.toml', toolSpecific: ['gemini'] },
    { relPath: 'commands-gemini/git-stage-commit.toml', templateName: 'git-stage-commit.toml', toolSpecific: ['gemini'] },
    { relPath: 'prompts/example.prompt.md', templateName: 'example-prompt.md', toolSpecific: ['copilot'] },
    { relPath: 'prompts/remember.prompt.md', templateName: 'remember-prompt.md', toolSpecific: ['copilot'] },
    { relPath: 'prompts/git-stage-commit.prompt.md', templateName: 'git-stage-commit-prompt.md', toolSpecific: ['copilot'] },
    { relPath: 'instructions/backend.instructions.md', templateName: 'backend-instructions.md', toolSpecific: ['copilot'] },
    { relPath: 'settings/claude.json', templateName: 'settings-claude.json', toolSpecific: ['claude'] },
    { relPath: 'settings/claude-mcp.json', templateName: 'settings-claude-mcp.json', toolSpecific: ['claude'] },
    { relPath: 'settings/gemini.json', templateName: 'settings-gemini.json', toolSpecific: ['gemini', 'antigravity'] },
    { relPath: 'settings/copilot-mcp.json', templateName: 'settings-copilot-mcp.json', toolSpecific: ['copilot'] },
    { relPath: 'ignore/.aiignore', templateName: 'aiignore' },
    { relPath: 'workflows/example.md', templateName: 'example-workflow.md', toolSpecific: ['antigravity'] },
    { relPath: 'workflows/remember.md', templateName: 'remember-workflow.md', toolSpecific: ['antigravity'] },
    { relPath: 'workflows/git-stage-commit.md', templateName: 'git-stage-commit-workflow.md', toolSpecific: ['antigravity'] },
    ...getKnowledgeSkeletonFiles(),
  ]

  return files.filter((f) => {
    if (f.toolSpecific && !f.toolSpecific.some((t) => tools.includes(t))) {
      return false
    }
    return true
  })
}

/**
 * Scaffold the .ai/ directory structure with template files.
 * Truly respects `options.dryRun` (writes nothing to disk when dryRun is true).
 */
export async function scaffoldAiDir(
  projectRoot: string,
  options: ScaffoldOptions
): Promise<string[]> {
  const { projectName, projectDescription, aiDir, tools, dryRun = false } = options
  const aiPath = join(projectRoot, aiDir)
  const vars: TemplateVars = { projectName, projectDescription, projectRoot }
  const createdFiles: string[] = []

  const files = getScaffoldTemplateFiles(tools)
  const manifest = dryRun ? null : (await readManifest(aiPath)) ?? createEmptyManifest()

  if (!dryRun) {
    await ensureDir(aiPath)
    await ensureDir(join(aiPath, 'rules'))
    await ensureDir(join(aiPath, 'commands'))
    await ensureDir(join(aiPath, 'commands-gemini'))
    await ensureDir(join(aiPath, 'skills'))
    await ensureDir(join(aiPath, 'prompts'))
    await ensureDir(join(aiPath, 'instructions'))
    await ensureDir(join(aiPath, 'settings'))
    await ensureDir(join(aiPath, 'ignore'))
    await ensureDir(join(aiPath, 'workflows'))
    await ensureDir(join(aiPath, 'knowledge', 'modules'))
    await ensureDir(join(aiPath, 'knowledge', 'decisions'))

    const gitkeepPath = join(aiPath, 'knowledge', 'decisions', '.gitkeep')
    if (!(await pathExists(gitkeepPath))) {
      await writeTextFile(gitkeepPath, '')
    }
  }

  for (const file of files) {
    const filePath = join(aiPath, file.relPath)
    if (await pathExists(filePath)) {
      continue
    }

    let content = getTemplateContent(file.templateName, vars)

    if (file.relPath === 'AI.md' && options.existingContent) {
      content +=
        '\n---\n\n## Imported Instructions\n\n' +
        '> The following content was imported from your existing AI tool instruction files\n' +
        '> during `dotai init`. Review and integrate into the sections above, then remove this block.\n\n' +
        options.existingContent +
        '\n'
    }

    const displayPath = `${aiDir}/${file.relPath}`
    if (dryRun) {
      logger.info(`[DRY RUN] Would create ${displayPath}`)
      createdFiles.push(displayPath)
      continue
    }

    await writeTextFile(filePath, content)
    if (manifest) {
      recordManifestEntry(manifest, file.relPath, content)
    }
    createdFiles.push(displayPath)
    logger.success(displayPath)
  }

  if (!dryRun && manifest) {
    await writeManifest(aiPath, manifest)
  }

  return createdFiles
}

/**
 * Update the project's .gitignore with dotai entries.
 */
export async function updateGitignore(
  projectRoot: string,
  entries: string[]
): Promise<number> {
  if (entries.length === 0) return 0

  const gitignorePath = join(projectRoot, '.gitignore')
  let existing = ''

  if (await pathExists(gitignorePath)) {
    existing = await readTextFile(gitignorePath)
  }

  const existingLines = new Set(existing.split('\n').map((l) => l.trim()))
  const newEntries: string[] = []

  for (const entry of entries) {
    if (!existingLines.has(entry)) {
      newEntries.push(entry)
    }
  }

  if (newEntries.length === 0) return 0

  const header = '\n# dotai — tool dirs are symlinks, managed by dotai\n'
  const additions = header + newEntries.join('\n') + '\n'

  await writeTextFile(gitignorePath, existing + additions)
  return newEntries.length
}
