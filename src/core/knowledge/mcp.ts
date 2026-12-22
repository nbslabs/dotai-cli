import { readdir, readFile, appendFile, writeFile, stat, mkdir } from 'fs/promises'
import { join, relative, resolve, isAbsolute } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { createInterface } from 'readline'
import ignoreFactory from 'ignore'
import { pathExists } from '../../utils/fs'
import { VERSION } from '../../version'

const execFileAsync = promisify(execFile)

export interface McpRequest {
  jsonrpc: '2.0'
  id?: number | string
  method: string
  params?: Record<string, unknown>
}

export interface McpResponse {
  jsonrpc: '2.0'
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string }
}

const MODULE_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

export function assertSafeSubpath(baseDir: string, candidatePath: string): string {
  const resolvedBase = resolve(baseDir)
  const resolvedCandidate = resolve(candidatePath)
  const rel = relative(resolvedBase, resolvedCandidate)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Access denied: path escapes allowed directory (${candidatePath})`)
  }
  return resolvedCandidate
}

export function validateModuleName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`Invalid module name: "${name}"`)
  }
  if (!MODULE_NAME_REGEX.test(trimmed)) {
    throw new Error(`Invalid module name "${name}": use letters, digits, dots, underscores, or hyphens`)
  }
  return trimmed
}

const TOOLS_MANIFEST = {
  tools: [
    {
      name: 'knowledge_query',
      description: 'Search the codebase knowledge base and return ranked matching sections',
      inputSchema: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'What you want to know about the codebase' },
          limit: { type: 'number', description: 'Maximum matching sections to return (default: 8)' },
        },
        required: ['question'],
      },
    },
    {
      name: 'knowledge_get_module',
      description: 'Get the full knowledge summary for a specific module or directory',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Module name as shown in INDEX.md' },
        },
        required: ['name'],
      },
    },
    {
      name: 'knowledge_recent_changes',
      description: 'Get recent codebase changes from the knowledge changelog blended with recent git commits',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Number of entries to return (default 10)' },
        },
      },
    },
    {
      name: 'knowledge_list_modules',
      description: 'List all modules in the knowledge base with a one-line summary',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'knowledge_append',
      description:
        'Persist a discovery or finding to the knowledge base so it survives across sessions. Use this whenever you discover something non-obvious about the codebase - gotchas, patterns, or module-specific insights.',
      inputSchema: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: ['gotchas', 'patterns'],
            description:
              'Which knowledge file to append to. Use "gotchas" for edge cases, bugs, and never-do rules. Use "patterns" for recurring code patterns.',
          },
          module: {
            type: 'string',
            description: 'If the finding is specific to a module, provide the module name (overrides target).',
          },
          finding: {
            type: 'string',
            description: 'The discovery to persist. Include file/function names and explain WHY. Keep under 3 sentences.',
          },
          agent: {
            type: 'string',
            description: 'Who discovered this (e.g. "claude", "gemini", "human")',
          },
        },
        required: ['finding'],
      },
    },
    {
      name: 'knowledge_explore',
      description:
        'Read source files from the project so you can perform deep analysis (respects .gitignore and supports offset pagination).',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative directory path to explore (e.g. "src/core"). Defaults to project root.',
          },
          extensions: {
            type: 'string',
            description: 'Comma-separated file extensions to include (e.g. "ts,js,py").',
          },
          maxFiles: {
            type: 'number',
            description: 'Maximum number of files to return per page (default: 15). Each file is truncated to 200 lines.',
          },
          offset: {
            type: 'number',
            description: 'Zero-based file offset for pagination (default: 0).',
          },
        },
      },
    },
    {
      name: 'knowledge_populate_ai_md',
      description:
        'Update the project-specific sections of AI.md (Project Overview, Architecture, Tech Stack, Coding Conventions, Key Commands, Important Constraints, Common Pitfalls) while preserving dotai headers.',
      inputSchema: {
        type: 'object',
        properties: {
          projectOverview: { type: 'string', description: 'Content for the "Project Overview" section.' },
          architecture: { type: 'string', description: 'Content for the "Architecture" section.' },
          techStack: { type: 'string', description: 'Content for the "Tech Stack" section.' },
          codingConventions: { type: 'string', description: 'Content for the "Coding Conventions" section.' },
          keyCommands: { type: 'string', description: 'Content for the "Key Commands" section.' },
          constraints: { type: 'string', description: 'Content for the "Important Constraints" section.' },
          pitfalls: { type: 'string', description: 'Content for the "Common Pitfalls" section.' },
        },
      },
    },
  ],
}

export class KnowledgeMcpServer {
  constructor(
    private knowledgePath: string,
    private projectRoot: string = join(knowledgePath, '..', '..'),
    private aiDir: string = '.ai'
  ) {}

  async start(): Promise<void> {
    const rl = createInterface({
      input: process.stdin,
      terminal: false,
    })

    for await (const line of rl) {
      const trimmed = line.trim()
      if (!trimmed) continue

      let req: McpRequest
      try {
        req = JSON.parse(trimmed) as McpRequest
      } catch {
        this.writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        })
        continue
      }

      const response = await this.handleRequest(req)
      if (response) {
        this.writeResponse(response)
      }
    }
  }

  async handleRequest(req: McpRequest): Promise<McpResponse | null> {
    try {
      switch (req.method) {
        case 'initialize': {
          const clientProtocol =
            typeof req.params?.protocolVersion === 'string'
              ? req.params.protocolVersion
              : '2024-11-05'
          return this.makeResult(req.id, {
            protocolVersion: clientProtocol,
            capabilities: { tools: {} },
            serverInfo: { name: 'dotai-knowledge', version: VERSION },
          })
        }

        case 'ping':
          return this.makeResult(req.id, {})

        case 'tools/list':
          return this.makeResult(req.id, TOOLS_MANIFEST)

        case 'tools/call':
          return await this.handleToolCall(req)

        case 'notifications/initialized':
          return null

        default:
          if (req.method.startsWith('notifications/') || req.id === undefined) {
            return null
          }
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32603, message: `Internal error: ${message}` },
      }
    }
  }

  private async handleToolCall(req: McpRequest): Promise<McpResponse> {
    const params = req.params as { name?: string; arguments?: Record<string, unknown> } | undefined
    const toolName = params?.name
    const args = params?.arguments ?? {}

    let content: string

    switch (toolName) {
      case 'knowledge_query':
        content = await this.toolQuery(String(args.question ?? ''), Number(args.limit) || 8)
        break
      case 'knowledge_get_module':
        content = await this.toolGetModule(String(args.name ?? ''))
        break
      case 'knowledge_recent_changes':
        content = await this.toolRecentChanges(Number(args.limit) || 10)
        break
      case 'knowledge_list_modules':
        content = await this.toolListModules()
        break
      case 'knowledge_append':
        content = await this.toolAppend(
          String(args.finding ?? ''),
          (args.target as string) ?? 'gotchas',
          args.module as string | undefined,
          (args.agent as string) ?? 'agent'
        )
        break
      case 'knowledge_explore':
        content = await this.toolExplore(
          args.path as string | undefined,
          args.extensions as string | undefined,
          Number(args.maxFiles) || 15,
          Math.max(0, Number(args.offset) || 0)
        )
        break
      case 'knowledge_populate_ai_md':
        content = await this.toolPopulateAiMd(args as Record<string, string>)
        break
      default:
        return {
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        }
    }

    return this.makeResult(req.id, {
      content: [{ type: 'text', text: content }],
    })
  }

  /**
   * Section-level TF/coverage ranked search across all markdown files in `.ai/knowledge/`.
   */
  private async toolQuery(question: string, limit: number = 8): Promise<string> {
    const terms = Array.from(
      new Set(
        question
          .toLowerCase()
          .split(/[^a-z0-9._-]+/)
          .filter((w) => w.length >= 2)
      )
    )
    if (terms.length === 0) return 'Please provide a search query.'

    const mdFiles = await this.getAllMarkdownFiles(this.knowledgePath)
    const scored: { file: string; heading: string; body: string; score: number }[] = []

    for (const filePath of mdFiles) {
      const content = await readFile(filePath, 'utf-8')
      const relFile = relative(this.knowledgePath, filePath).replace(/\\/g, '/')
      // Split into sections at ## or ### headings
      const sections = content.split(/(?=^#{2,3}\s+)/m)

      for (const sec of sections) {
        const trimmed = sec.trim()
        if (!trimmed) continue
        const firstLineEnd = trimmed.indexOf('\n')
        const heading = firstLineEnd === -1 ? trimmed : trimmed.slice(0, firstLineEnd)
        const lowerHeading = heading.toLowerCase()
        const lowerBody = trimmed.toLowerCase()

        let matchedTerms = 0
        let score = 0
        for (const term of terms) {
          let occurrences = 0
          let pos = lowerBody.indexOf(term)
          while (pos !== -1) {
            occurrences++
            pos = lowerBody.indexOf(term, pos + term.length)
          }
          if (occurrences > 0) {
            matchedTerms++
            // Log-scaled TF + heading boost
            score += 1 + Math.log(occurrences)
            if (lowerHeading.includes(term)) score += 2
          }
        }

        if (matchedTerms > 0) {
          // Boost sections covering a higher fraction of query terms
          score *= 1 + matchedTerms / terms.length
          scored.push({ file: relFile, heading, body: trimmed, score })
        }
      }
    }

    if (scored.length === 0) {
      return `No results found for: "${question}"`
    }

    scored.sort((a, b) => b.score - a.score)
    const top = scored.slice(0, limit)
    const formatted = top
      .map((s) => `#### ${s.file}\n${s.body}`)
      .join('\n\n---\n\n')

    return `## Search Results for "${question}" (${top.length} of ${scored.length} matching sections)\n\n${formatted}`
  }

  private async toolGetModule(name: string): Promise<string> {
    const safeName = validateModuleName(name)
    const modulesDir = join(this.knowledgePath, 'modules')
    const modulePath = assertSafeSubpath(modulesDir, join(modulesDir, `${safeName}.md`))

    if (!(await pathExists(modulePath))) {
      return `Module "${safeName}" not found. Call \`knowledge_list_modules\` to see available modules.`
    }
    return await readFile(modulePath, 'utf-8')
  }

  /**
   * Return recent knowledge changelog entries blended with recent git log commits.
   */
  private async toolRecentChanges(limit: number = 10): Promise<string> {
    const parts: string[] = []

    const changelogPath = join(this.knowledgePath, 'changelog.md')
    if (await pathExists(changelogPath)) {
      const content = await readFile(changelogPath, 'utf-8')
      const entries = content.split(/^## /m).slice(1, limit + 1)
      if (entries.length > 0) {
        parts.push(
          '### Knowledge Changelog\n\n' + entries.map((e) => `## ${e.trim()}`).join('\n\n')
        )
      }
    }

    // Blend recent git commits if inside a git repository
    if (await pathExists(join(this.projectRoot, '.git'))) {
      try {
        const { stdout } = await execFileAsync(
          'git',
          ['log', `-n`, String(limit), '--pretty=format:- `%h` (%ad) %s', '--date=short'],
          { cwd: this.projectRoot }
        )
        const trimmed = stdout.trim()
        if (trimmed) {
          parts.push(`### Recent Git Commits\n\n${trimmed}`)
        }
      } catch {
        // Ignore if git is unavailable or repo has no commits yet
      }
    }

    if (parts.length === 0) {
      return 'No recent changes found. Use `/learn` or `knowledge_append` to start tracking changes.'
    }

    return parts.join('\n\n---\n\n')
  }

  private async toolListModules(): Promise<string> {
    const modulesDir = join(this.knowledgePath, 'modules')
    if (!(await pathExists(modulesDir))) {
      return 'No modules indexed yet. Run `/learn` to populate the knowledge base.'
    }

    const entries = await readdir(modulesDir)
    const mdFiles = entries.filter((e) => e.endsWith('.md'))

    if (mdFiles.length === 0) {
      return 'No modules indexed yet.'
    }

    const lines = ['## Indexed Modules', '']
    for (const file of mdFiles) {
      const name = file.replace('.md', '')
      lines.push(`- **${name}** - see \`modules/${file}\``)
    }

    return lines.join('\n')
  }

  private async toolAppend(
    finding: string,
    target: string,
    module?: string,
    agent: string = 'agent'
  ): Promise<string> {
    if (!finding.trim()) return 'Error: finding text is required.'

    const timestamp = new Date().toISOString()
    const entry = `\n### ${timestamp} - by ${agent}\n${finding.trim()}\n`

    let targetPath: string
    let targetName: string

    if (module) {
      const safeModule = validateModuleName(module)
      const modulesDir = join(this.knowledgePath, 'modules')
      targetPath = assertSafeSubpath(modulesDir, join(modulesDir, `${safeModule}.md`))
      targetName = `modules/${safeModule}.md`
    } else if (target === 'patterns') {
      targetPath = assertSafeSubpath(this.knowledgePath, join(this.knowledgePath, 'patterns.md'))
      targetName = 'patterns.md'
    } else {
      targetPath = assertSafeSubpath(this.knowledgePath, join(this.knowledgePath, 'gotchas.md'))
      targetName = 'gotchas.md'
    }

    if (!(await pathExists(targetPath))) {
      const dir = join(targetPath, '..')
      if (!(await pathExists(dir))) {
        await mkdir(dir, { recursive: true })
      }

      let header = ''
      if (module) {
        header = `<!-- AUTO-GENERATED: safe to edit, do not delete header -->\n# Module: ${module}\n\n> Auto-created by knowledge_append.\n`
      } else if (target === 'patterns') {
        header = `<!-- AUTO-GENERATED: safe to edit, do not delete header -->\n# Patterns\n\n> Recurring code patterns.\n> Added by: AI agents and humans.\n`
      } else {
        header = `<!-- AUTO-GENERATED: safe to edit, do not delete header -->\n# Gotchas & Edge Cases\n\n> Things that are NOT obvious from reading the code.\n> Added by: AI agents and humans.\n`
      }

      await writeFile(targetPath, header, 'utf-8')
    }

    await appendFile(targetPath, entry, 'utf-8')
    await this.prependChangelog(timestamp, targetName, agent, finding.trim())

    return `OK: Finding appended to ${targetName}`
  }

  private async prependChangelog(
    timestamp: string,
    targetName: string,
    agent: string,
    finding: string
  ): Promise<void> {
    const changelogPath = join(this.knowledgePath, 'changelog.md')
    const marker = '<!-- Entries are prepended (newest first) -->'
    const summary = finding.length > 160 ? finding.slice(0, 157) + '...' : finding
    const entry = `\n## ${timestamp} — ${targetName} (${agent})\n${summary}\n`

    if (!(await pathExists(changelogPath))) {
      await mkdir(this.knowledgePath, { recursive: true })
      await writeFile(
        changelogPath,
        `<!-- AUTO-GENERATED: safe to edit, do not delete header -->\n# Knowledge Changelog\n\n${marker}\n${entry}`,
        'utf-8'
      )
      return
    }

    const existing = await readFile(changelogPath, 'utf-8')
    if (existing.includes(marker)) {
      await writeFile(changelogPath, existing.replace(marker, `${marker}\n${entry}`), 'utf-8')
    } else {
      await appendFile(changelogPath, entry, 'utf-8')
    }
  }

  private async loadIgnoreFilter() {
    const ig = ignoreFactory()
    for (const rel of ['.gitignore', join(this.aiDir, 'ignore', '.aiignore')]) {
      const p = join(this.projectRoot, rel)
      if (await pathExists(p)) {
        try {
          const content = await readFile(p, 'utf-8')
          ig.add(content)
        } catch {
          // Ignore unreadable files
        }
      }
    }
    return ig
  }

  /**
   * Read source files with .gitignore filtering and `offset` pagination.
   */
  private async toolExplore(
    dirPath?: string,
    extensions?: string,
    maxFiles: number = 15,
    offset: number = 0
  ): Promise<string> {
    const SKIP_DIRS = new Set([
      'node_modules', '.git', 'dist', 'build', 'out', 'target',
      '.ai', '.claude', '.gemini', '.agents',
      '__pycache__', '.venv', 'venv', '.next', '.nuxt',
    ])

    const DEFAULT_EXTS = new Set([
      '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
      '.java', '.py', '.go', '.rs', '.rb', '.cs',
      '.json', '.yaml', '.yml', '.toml', '.md',
    ])

    const allowedExts = extensions
      ? new Set(extensions.split(',').map((e) => (e.startsWith('.') ? e.trim() : `.${e.trim()}`)))
      : DEFAULT_EXTS

    const targetDir = dirPath
      ? assertSafeSubpath(this.projectRoot, join(this.projectRoot, dirPath))
      : resolve(this.projectRoot)

    if (!(await pathExists(targetDir))) {
      return `Error: directory not found: ${dirPath ?? this.projectRoot}`
    }

    const ig = await this.loadIgnoreFilter()
    const matchedPaths: { fullPath: string; relPosix: string }[] = []

    const collectPaths = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true })
      entries.sort((a, b) => a.name.localeCompare(b.name))

      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        const relPosix = relative(this.projectRoot, fullPath).replace(/\\/g, '/')

        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
          if (relPosix && ig.ignores(`${relPosix}/`)) continue
          await collectPaths(fullPath)
        } else if (entry.isFile()) {
          if (relPosix && ig.ignores(relPosix)) continue
          const dotIdx = entry.name.lastIndexOf('.')
          if (dotIdx === -1) continue
          const ext = entry.name.substring(dotIdx)
          if (!allowedExts.has(ext)) continue
          const fileStat = await stat(fullPath)
          if (fileStat.size > 100 * 1024) continue
          matchedPaths.push({ fullPath, relPosix })
        }
      }
    }

    await collectPaths(targetDir)

    if (matchedPaths.length === 0) {
      return `No source files found in: ${dirPath ?? '.'}`
    }

    const page = matchedPaths.slice(offset, offset + maxFiles)
    if (page.length === 0) {
      return `No more files at offset ${offset} (total matched: ${matchedPaths.length}).`
    }

    const MAX_LINES = 200
    const files: { path: string; content: string }[] = []

    for (const item of page) {
      const content = await readFile(item.fullPath, 'utf-8')
      const lines = content.split('\n')
      const truncated =
        lines.length > MAX_LINES
          ? lines.slice(0, MAX_LINES).join('\n') + `\n... (truncated, ${lines.length} total lines)`
          : content
      files.push({ path: item.relPosix, content: truncated })
    }

    const nextOffset = offset + page.length
    const hasMore = nextOffset < matchedPaths.length
    const paginationNote = hasMore
      ? `\n\n---\nShowing ${offset + 1}–${nextOffset} of ${matchedPaths.length} files. Call again with \`offset: ${nextOffset}\` for the next page.`
      : `\n\n---\nShowing ${offset + 1}–${nextOffset} of ${matchedPaths.length} files (end of results).`

    const output = files.map((f) => `## ${f.path}\n\`\`\`\n${f.content}\n\`\`\``).join('\n\n')
    return `# Source Files (${files.length} of ${matchedPaths.length} from ${dirPath ?? '.'})\n\n${output}${paginationNote}`
  }

  private async toolPopulateAiMd(sections: Record<string, string>): Promise<string> {
    const aiMdPath = assertSafeSubpath(this.projectRoot, join(this.projectRoot, this.aiDir, 'AI.md'))

    if (!(await pathExists(aiMdPath))) {
      return 'Error: AI.md not found. Run `dotai init` first.'
    }

    const existing = await readFile(aiMdPath, 'utf-8')

    const sectionMap: Record<string, string> = {
      projectOverview: '## Project Overview',
      architecture: '## Architecture',
      techStack: '## Tech Stack',
      codingConventions: '## Coding Conventions',
      keyCommands: '## Key Commands',
      constraints: '## Important Constraints',
      pitfalls: '## Common Pitfalls',
    }

    let updated = existing

    for (const [key, heading] of Object.entries(sectionMap)) {
      const value = sections[key]
      if (!value || !value.trim()) continue

      const headingIdx = updated.indexOf(heading)
      if (headingIdx === -1) continue

      const afterHeading = headingIdx + heading.length
      const nextHeadingMatch = updated.substring(afterHeading).match(/\n## /)
      const nextHeadingIdx = nextHeadingMatch
        ? afterHeading + (nextHeadingMatch.index ?? updated.length)
        : updated.length

      updated =
        updated.substring(0, afterHeading) +
        '\n\n' +
        value.trim() +
        '\n\n' +
        updated.substring(nextHeadingIdx)
    }

    await writeFile(aiMdPath, updated, 'utf-8')
    const changedSections = Object.keys(sections).filter((k) => sections[k]?.trim())
    return `OK: Updated AI.md - sections modified: ${changedSections.join(', ')}`
  }

  private makeResult(id: number | string | undefined, result: unknown): McpResponse {
    return { jsonrpc: '2.0', id: id ?? null, result }
  }

  private writeResponse(response: McpResponse): void {
    process.stdout.write(JSON.stringify(response) + '\n')
  }

  private async getAllMarkdownFiles(dirPath: string): Promise<string[]> {
    const results: string[] = []
    if (!(await pathExists(dirPath))) return results

    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name)
      if (entry.isDirectory()) {
        const subFiles = await this.getAllMarkdownFiles(fullPath)
        results.push(...subFiles)
      } else if (entry.name.endsWith('.md')) {
        results.push(fullPath)
      }
    }

    return results
  }
}
