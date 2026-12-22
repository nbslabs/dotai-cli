import type { CommandModule } from 'yargs'
import { join } from 'path'
import { readdir, cp } from 'fs/promises'
import pc from 'picocolors'
import { logger } from '../utils/logger'
import { pathExists, readTextFile, writeTextFile, readJsonFile, writeJsonFile, isSymbolicLink, isSameFile } from '../utils/fs'
import { parseFrontmatter, compileProject } from '../core/compiler'
import { getMcpTargets } from '../core/registry'
import { writeConfig } from '../core/config'
import { enableAnnotateInProject } from '../annotate/project'
import { detectLegacyPythonInstall } from '../annotate/process'
import { getAnnotateHome, getAnnotatePort } from '../annotate/paths'
import { withProject, type GlobalFlags } from '../utils/command'

interface ImportArgs extends GlobalFlags {
  'dry-run'?: boolean
  force?: boolean
  build?: boolean
}

interface ImportedItem {
  from: string
  to: string
  kind: 'instructions' | 'command' | 'rule' | 'skill' | 'mcp' | 'annotate'
}

/**
 * Check if a file/dir is already linked to `.ai/` (avoid importing our own symlinks/hardlinks).
 */
async function isAlreadyManaged(candidatePath: string, aiPath: string, aiSubpath?: string): Promise<boolean> {
  if (await isSymbolicLink(candidatePath)) return true
  if (aiSubpath && (await isSameFile(candidatePath, join(aiPath, aiSubpath)))) return true
  return false
}

function parseGeminiToml(raw: string): { description: string; prompt: string } | null {
  const descMatch = raw.match(/^\s*description\s*=\s*"((?:\\.|[^"])*)"/m)
  const multiPrompt = raw.match(/^\s*prompt\s*=\s*"""([\s\S]*?)"""/m)
  const singlePrompt = raw.match(/^\s*prompt\s*=\s*"((?:\\.|[^"])*)"/m)
  const prompt = multiPrompt ? multiPrompt[1].trim() : singlePrompt ? singlePrompt[1].trim() : ''
  if (!prompt) return null
  return {
    description: descMatch ? descMatch[1] : 'Imported Gemini command',
    prompt: prompt.replace(/\{\{args\}\}/g, '$ARGUMENTS'),
  }
}

export const importCommand: CommandModule<{}, ImportArgs> = {
  command: 'import',
  describe: 'Import existing native configs (.claude, .gemini, .github, .cursor, .windsurfrules, .mcp.json) into .ai/',
  builder: (yargs) =>
    yargs
      .option('dry-run', {
        type: 'boolean',
        description: 'Show what would be imported without writing files',
      })
      .option('force', {
        alias: 'f',
        type: 'boolean',
        description: 'Overwrite existing files in .ai/',
      })
      .option('build', {
        type: 'boolean',
        default: true,
        description: 'Run `dotai build` after importing (use --no-build to skip)',
      }),

  handler: withProject<ImportArgs>('Import', async ({ projectRoot, config, aiDir, aiPath }, argv) => {
    const dryRun = Boolean(argv['dry-run'])
    const force = Boolean(argv.force)
    const imported: ImportedItem[] = []
    const skipped: string[] = []

    const saveFile = async (from: string, relTo: string, content: string, kind: ImportedItem['kind']) => {
      const destPath = join(aiPath, relTo)
      if (!force && (await pathExists(destPath))) {
        skipped.push(`${from} → ${aiDir}/${relTo} (exists)`)
        return
      }
      if (!dryRun) {
        await writeTextFile(destPath, content)
      }
      imported.push({ from, to: `${aiDir}/${relTo}`, kind })
    }

    // 1. Native instruction files (including .cursorrules, .windsurfrules)
    const instCandidates = [
      'CLAUDE.md',
      'GEMINI.md',
      'AGENTS.md',
      '.github/copilot-instructions.md',
      '.cursorrules',
      '.windsurfrules',
    ]
    const aiMdPath = join(aiPath, 'AI.md')
    let aiMdContent = (await pathExists(aiMdPath)) ? await readTextFile(aiMdPath) : ''
    let aiMdChanged = false

    for (const rel of instCandidates) {
      const full = join(projectRoot, rel)
      if (!(await pathExists(full))) continue
      if (await isAlreadyManaged(full, aiPath, 'AI.md')) continue
      const content = (await readTextFile(full)).trim()
      if (!content || aiMdContent.includes(content.slice(0, 80))) continue
      aiMdContent += `\n\n---\n\n<!-- Imported from ${rel} -->\n${content}\n`
      aiMdChanged = true
      imported.push({ from: rel, to: `${aiDir}/AI.md`, kind: 'instructions' })
    }
    if (aiMdChanged && !dryRun) {
      await writeTextFile(aiMdPath, aiMdContent)
    }

    // 2. Claude commands (.claude/commands/*.md)
    const claudeCmdDir = join(projectRoot, '.claude', 'commands')
    if ((await pathExists(claudeCmdDir)) && !(await isAlreadyManaged(claudeCmdDir, aiPath))) {
      for (const file of (await readdir(claudeCmdDir)).filter((f) => f.endsWith('.md'))) {
        const content = await readTextFile(join(claudeCmdDir, file))
        await saveFile(`.claude/commands/${file}`, `commands/${file}`, content, 'command')
      }
    }

    // 3. Claude skills (.claude/skills/<name>/)
    const claudeSkillsDir = join(projectRoot, '.claude', 'skills')
    if ((await pathExists(claudeSkillsDir)) && !(await isAlreadyManaged(claudeSkillsDir, aiPath))) {
      const entries = await readdir(claudeSkillsDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const destDir = join(aiPath, 'skills', entry.name)
        if (!force && (await pathExists(destDir))) {
          skipped.push(`.claude/skills/${entry.name} (exists)`)
          continue
        }
        if (!dryRun) {
          await cp(join(claudeSkillsDir, entry.name), destDir, { recursive: true, force: true })
        }
        imported.push({
          from: `.claude/skills/${entry.name}`,
          to: `${aiDir}/skills/${entry.name}`,
          kind: 'skill',
        })
      }
    }

    // 4. Gemini commands (.gemini/commands/*.toml) -> canonical .ai/commands/*.md
    const geminiCmdDir = join(projectRoot, '.gemini', 'commands')
    if ((await pathExists(geminiCmdDir)) && !(await isAlreadyManaged(geminiCmdDir, aiPath))) {
      for (const file of (await readdir(geminiCmdDir)).filter((f) => f.endsWith('.toml'))) {
        const parsed = parseGeminiToml(await readTextFile(join(geminiCmdDir, file)))
        if (!parsed) continue
        const name = file.slice(0, -5)
        const canonical = `---\ndescription: "${parsed.description.replace(/"/g, '\\"')}"\n---\n\n# /${name}\n\n${parsed.prompt}\n`
        await saveFile(`.gemini/commands/${file}`, `commands/${name}.md`, canonical, 'command')
      }
    }

    // 5. Copilot prompts (.github/prompts/*.prompt.md) -> canonical .ai/commands/*.md
    const copilotPromptsDir = join(projectRoot, '.github', 'prompts')
    if ((await pathExists(copilotPromptsDir)) && !(await isAlreadyManaged(copilotPromptsDir, aiPath))) {
      for (const file of (await readdir(copilotPromptsDir)).filter((f) => f.endsWith('.prompt.md'))) {
        const raw = await readTextFile(join(copilotPromptsDir, file))
        const { meta, body } = parseFrontmatter(raw)
        const name = file.slice(0, -'.prompt.md'.length)
        const desc = typeof meta.description === 'string' ? meta.description : `${name} command`
        const canonical = `---\ndescription: "${desc.replace(/"/g, '\\"')}"\n---\n\n${body.trim().replace(/\$\{input:[^}]+\}/g, '$ARGUMENTS')}\n`
        await saveFile(`.github/prompts/${file}`, `commands/${name}.md`, canonical, 'command')
      }
    }

    // 6. Copilot instructions (.github/instructions/*.instructions.md) -> canonical .ai/rules/*.md
    const copilotInstDir = join(projectRoot, '.github', 'instructions')
    if ((await pathExists(copilotInstDir)) && !(await isAlreadyManaged(copilotInstDir, aiPath))) {
      for (const file of (await readdir(copilotInstDir)).filter((f) => f.endsWith('.instructions.md'))) {
        const raw = await readTextFile(join(copilotInstDir, file))
        const { meta, body } = parseFrontmatter(raw)
        const name = file.slice(0, -'.instructions.md'.length)
        const desc = typeof meta.description === 'string' ? meta.description : `${name} rules`
        const applyTo = typeof meta.applyTo === 'string' ? meta.applyTo : ''
        const alwaysApply = applyTo === '**'
        const globsLine = applyTo && applyTo !== '**' ? `\nglobs: "${applyTo}"` : ''
        const canonical = `---\ndescription: ${desc}${globsLine}\nalwaysApply: ${alwaysApply}\n---\n\n${body.trim()}\n`
        await saveFile(`.github/instructions/${file}`, `rules/${name}.md`, canonical, 'rule')
      }
    }

    // 7. Cursor rules (.cursor/rules/*.mdc) -> canonical .ai/rules/*.md
    const cursorRulesDir = join(projectRoot, '.cursor', 'rules')
    if ((await pathExists(cursorRulesDir)) && !(await isAlreadyManaged(cursorRulesDir, aiPath))) {
      for (const file of (await readdir(cursorRulesDir)).filter((f) => f.endsWith('.mdc'))) {
        const raw = await readTextFile(join(cursorRulesDir, file))
        const { meta, body } = parseFrontmatter(raw)
        const name = file.slice(0, -4)
        const desc = typeof meta.description === 'string' ? meta.description : `${name} rules`
        const alwaysApply = meta.alwaysApply === true
        const globsLine = typeof meta.globs === 'string' && meta.globs ? `\nglobs: "${meta.globs}"` : ''
        const canonical = `---\ndescription: ${desc}${globsLine}\nalwaysApply: ${alwaysApply}\n---\n\n${body.trim()}\n`
        await saveFile(`.cursor/rules/${file}`, `rules/${name}.md`, canonical, 'rule')
      }
    }

    // 8. MCP servers (.mcp.json, .vscode/mcp.json, .cursor/mcp.json)
    const mcpSources: { rel: string; key: 'mcpServers' | 'servers'; aiSub: string }[] = [
      { rel: '.mcp.json', key: 'mcpServers', aiSub: 'settings/claude-mcp.json' },
      { rel: '.vscode/mcp.json', key: 'servers', aiSub: 'settings/copilot-mcp.json' },
      { rel: '.cursor/mcp.json', key: 'mcpServers', aiSub: 'settings/cursor-mcp.json' },
    ]
    const discoveredServers: { name: string; cfg: unknown; from: string }[] = []
    for (const src of mcpSources) {
      const full = join(projectRoot, src.rel)
      if (!(await pathExists(full))) continue
      if (await isAlreadyManaged(full, aiPath, src.aiSub)) continue
      try {
        const parsed = await readJsonFile<Record<string, unknown>>(full)
        const map = parsed[src.key] as Record<string, unknown> | undefined
        if (!map || typeof map !== 'object') continue
        for (const [name, cfg] of Object.entries(map)) {
          discoveredServers.push({ name, cfg, from: src.rel })
        }
      } catch {
        // Ignore malformed JSON
      }
    }

    if (discoveredServers.length > 0) {
      for (const target of getMcpTargets(config.tools, config.customTools)) {
        const targetPath = join(aiPath, target.settingsFile)
        const settings: Record<string, unknown> = (await pathExists(targetPath))
          ? await readJsonFile<Record<string, unknown>>(targetPath)
          : { [target.key]: {} }
        const map = (settings[target.key] as Record<string, unknown>) || {}
        let dirty = false
        for (const srv of discoveredServers) {
          if (!map[srv.name] || force) {
            map[srv.name] = srv.cfg
            dirty = true
            imported.push({
              from: `${srv.from}#${srv.name}`,
              to: `${aiDir}/${target.settingsFile}`,
              kind: 'mcp',
            })
          }
        }
        if (dirty && !dryRun) {
          settings[target.key] = map
          await writeJsonFile(targetPath, settings)
        }
      }
    }

    // 9. UI Annotate (.ui-annotate.json rebuild config + legacy global skill detection)
    const legacyAnnotatePath = join(projectRoot, '.ui-annotate.json')
    if (await pathExists(legacyAnnotatePath)) {
      try {
        const legacy = await readJsonFile<{ rebuild?: unknown[] }>(legacyAnnotatePath)
        if (Array.isArray(legacy.rebuild) && legacy.rebuild.length > 0) {
          if (!dryRun) {
            await enableAnnotateInProject(projectRoot, config)
            await writeConfig(projectRoot, config)
          }
          imported.push({
            from: '.ui-annotate.json',
            to: '.dotai.json (annotate.rebuild)',
            kind: 'annotate',
          })
        }
      } catch {
        // Ignore malformed .ui-annotate.json
      }
    }

    const legacyPy = await detectLegacyPythonInstall(getAnnotateHome(), getAnnotatePort())
    if (legacyPy.globalSkillLinks.length > 0 && !argv.json) {
      logger.dim(
        `Note: found legacy global ui-annotate skill link(s): ${legacyPy.globalSkillLinks.join(', ')}. Run \`dotai annotate\` to migrate.`
      )
    }

    if (!dryRun && argv.build !== false && imported.length > 0) {
      await compileProject(aiPath, config.tools)
    }

    if (argv.json) {
      console.log(JSON.stringify({ dryRun, imported, skipped }, null, 2))
      return
    }

    logger.title('dotai import')
    logger.newline()

    if (imported.length === 0) {
      logger.dim('No unmanaged native tool configs found to import.')
      if (skipped.length > 0) logger.dim(`${skipped.length} item(s) skipped (already exist in ${aiDir}/)`)
      return
    }

    for (const item of imported) {
      logger.success(
        `${dryRun ? '[DRY RUN] ' : ''}${pc.dim(`[${item.kind}]`)} ${item.from} → ${item.to}`
      )
    }
    if (skipped.length > 0) {
      logger.dim(`${skipped.length} item(s) skipped (use --force to overwrite)`)
    }
    logger.newline()
    logger.success(
      dryRun
        ? `[DRY RUN] Would import ${imported.length} item(s).`
        : `Imported ${imported.length} item(s) into ${aiDir}/.`
    )
  }),
}
