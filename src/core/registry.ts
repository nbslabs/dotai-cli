export type LinkStrategy =
  | { type: 'dir-symlink' }
  | { type: 'file-symlink' }
  | { type: 'dir-junction' }

export interface ToolLink {
  source: string       // relative to .ai/
  target: string       // relative to project root (or home dir for globalLinks)
  strategy: LinkStrategy
  required: boolean    // if true, init always creates this even if source missing
  description: string
}

export type CommandFormat = 'claude-md' | 'gemini-toml' | 'antigravity-md' | 'copilot-prompt'

export interface ToolCommandConfig {
  dir: string          // relative to .ai/ (e.g. 'commands', 'commands-gemini')
  ext: string          // file extension (e.g. '.md', '.toml', '.prompt.md')
  label: string        // display label
  format: CommandFormat
}

export interface ToolMcpConfig {
  settingsFile: string            // relative to .ai/ (e.g. 'settings/claude-mcp.json')
  key: 'mcpServers' | 'servers'   // JSON top-level key holding server definitions
}

export interface ToolDefinition {
  id: string
  name: string
  dirName: string                 // the native dir name (e.g. ".claude")
  docsUrl: string
  links: ToolLink[]
  globalLinks?: ToolLink[]        // user-level links for `dotai init --global` (~/.ai/)
  gitignore: string[]             // entries to add to .gitignore
  commands?: ToolCommandConfig    // slash command / prompt / workflow format
  mcp?: ToolMcpConfig             // MCP server config file & key
  toolSpecificFiles: string[]     // files deleted by `dotai remove <tool> --purge`
  optional?: boolean              // true for community/optional tools outside default 4
}

/**
 * User-defined tool schema accepted in `.dotai.json` -> `"customTools": [...]`.
 */
export interface CustomToolDefinition {
  id: string
  name: string
  dirName?: string
  docsUrl?: string
  links: {
    source: string
    target: string
    type?: 'file' | 'dir'
    required?: boolean
    description?: string
  }[]
  gitignore?: string[]
  mcp?: ToolMcpConfig
}

/**
 * Core 4 built-in tools selected by default in `dotai init`.
 */
export const TOOL_REGISTRY: ToolDefinition[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    dirName: '.claude',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
    links: [
      {
        source: 'AI.md',
        target: 'CLAUDE.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Claude Code instructions file (→ AI.md)',
      },
      {
        source: 'settings/claude.json',
        target: '.claude/settings.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Claude Code settings',
      },
      {
        source: 'settings/claude-mcp.json',
        target: '.mcp.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Claude Code project MCP servers',
      },
      {
        source: 'commands',
        target: '.claude/commands',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Claude custom slash commands',
      },
      {
        source: 'skills',
        target: '.claude/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Claude skill packages',
      },
      {
        source: 'rules',
        target: '.claude/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Claude coding rules directory',
      },
      {
        source: 'knowledge',
        target: '.claude/knowledge',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Persistent codebase knowledge base',
      },
    ],
    globalLinks: [
      {
        source: 'AI.md',
        target: '.claude/CLAUDE.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Claude global instructions (~/.claude/CLAUDE.md)',
      },
      {
        source: 'commands',
        target: '.claude/commands',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Claude global commands',
      },
      {
        source: 'skills',
        target: '.claude/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Claude global skills',
      },
    ],
    gitignore: ['.claude/', 'CLAUDE.md', '.mcp.json'],
    commands: {
      dir: 'commands',
      ext: '.md',
      label: 'commands',
      format: 'claude-md',
    },
    mcp: {
      settingsFile: 'settings/claude-mcp.json',
      key: 'mcpServers',
    },
    toolSpecificFiles: ['settings/claude.json', 'settings/claude-mcp.json'],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    dirName: '.gemini',
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
    links: [
      {
        source: 'AI.md',
        target: 'GEMINI.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Gemini CLI context file (→ AI.md)',
      },
      {
        source: 'settings/gemini.json',
        target: '.gemini/settings.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Gemini CLI settings',
      },
      {
        source: 'commands-gemini',
        target: '.gemini/commands',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Gemini custom commands (.toml format)',
      },
      {
        source: 'skills',
        target: '.gemini/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Gemini CLI skill packages',
      },
      {
        source: 'ignore/.aiignore',
        target: '.geminiignore',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Gemini ignore file',
      },
      {
        source: 'rules',
        target: '.gemini/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Gemini coding rules directory',
      },
      {
        source: 'knowledge',
        target: '.gemini/knowledge',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Persistent codebase knowledge base',
      },
    ],
    globalLinks: [
      {
        source: 'AI.md',
        target: '.gemini/GEMINI.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Gemini global instructions (~/.gemini/GEMINI.md)',
      },
      {
        source: 'commands-gemini',
        target: '.gemini/commands',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Gemini global commands',
      },
      {
        source: 'skills',
        target: '.gemini/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Gemini global skills',
      },
    ],
    gitignore: ['.gemini/', 'GEMINI.md', '.geminiignore'],
    commands: {
      dir: 'commands-gemini',
      ext: '.toml',
      label: 'commands-gemini',
      format: 'gemini-toml',
    },
    mcp: {
      settingsFile: 'settings/gemini.json',
      key: 'mcpServers',
    },
    toolSpecificFiles: ['settings/gemini.json', 'commands-gemini'],
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    dirName: '.github',
    docsUrl: 'https://docs.github.com/en/copilot',
    links: [
      {
        source: 'AI.md',
        target: '.github/copilot-instructions.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Copilot instructions file (→ AI.md)',
      },
      {
        source: 'settings/copilot-mcp.json',
        target: '.vscode/mcp.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'VS Code / Copilot MCP servers',
      },
      {
        source: 'instructions',
        target: '.github/instructions',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Copilot path-specific instructions',
      },
      {
        source: 'prompts',
        target: '.github/prompts',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Copilot prompt files',
      },
      {
        source: 'skills',
        target: '.github/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Copilot skill packages',
      },
      {
        source: 'knowledge',
        target: '.github/knowledge',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Persistent codebase knowledge base',
      },
    ],
    gitignore: [
      '.github/copilot-instructions.md',
      '.github/instructions',
      '.github/prompts',
      '.github/skills',
      '.github/knowledge',
      '.vscode/mcp.json',
    ],
    commands: {
      dir: 'prompts',
      ext: '.prompt.md',
      label: 'prompts',
      format: 'copilot-prompt',
    },
    mcp: {
      settingsFile: 'settings/copilot-mcp.json',
      key: 'servers',
    },
    toolSpecificFiles: ['instructions', 'prompts', 'settings/copilot-mcp.json'],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    dirName: '.gemini',
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
    links: [
      {
        source: 'AI.md',
        target: 'GEMINI.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Antigravity instructions file (→ AI.md)',
      },
      {
        source: 'AI.md',
        target: 'AGENTS.md',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Antigravity AGENTS.md cross-tool standard (→ AI.md)',
      },
      {
        source: 'settings/gemini.json',
        target: '.gemini/settings.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Antigravity settings',
      },
      {
        source: 'rules',
        target: '.agents/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Antigravity rules directory',
      },
      {
        source: 'workflows',
        target: '.agents/workflows',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Antigravity workflows directory',
      },
      {
        source: 'skills',
        target: '.agents/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Antigravity skill packages',
      },
      {
        source: 'knowledge',
        target: '.gemini/knowledge',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Persistent codebase knowledge base',
      },
    ],
    globalLinks: [
      {
        source: 'AI.md',
        target: '.gemini/GEMINI.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Antigravity global instructions',
      },
      {
        source: 'skills',
        target: '.agents/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Antigravity global skills',
      },
    ],
    gitignore: ['.agents/', 'AGENTS.md', '.gemini/', 'GEMINI.md'],
    commands: {
      dir: 'workflows',
      ext: '.md',
      label: 'workflows',
      format: 'antigravity-md',
    },
    mcp: {
      settingsFile: 'settings/gemini.json',
      key: 'mcpServers',
    },
    toolSpecificFiles: ['workflows'],
  },
]

/**
 * Optional community tools (pluggable data-driven definitions).
 * Available via `dotai add <id>` or `dotai init --tools ...,cursor,codex`.
 */
export const OPTIONAL_TOOL_REGISTRY: ToolDefinition[] = [
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    dirName: '.codex',
    docsUrl: 'https://github.com/openai/codex',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: 'AGENTS.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Codex CLI instructions file (→ AI.md)',
      },
      {
        source: 'skills',
        target: '.codex/skills',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Codex skill packages',
      },
    ],
    globalLinks: [
      {
        source: 'AI.md',
        target: '.codex/AGENTS.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Codex global instructions (~/.codex/AGENTS.md)',
      },
    ],
    gitignore: ['AGENTS.md', '.codex/'],
    toolSpecificFiles: [],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    dirName: '.cursor',
    docsUrl: 'https://docs.cursor.com',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: 'AGENTS.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Cursor AGENTS.md instructions (→ AI.md)',
      },
      {
        source: 'rules-cursor',
        target: '.cursor/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Cursor .mdc rules directory (compiled by dotai build)',
      },
      {
        source: 'settings/cursor-mcp.json',
        target: '.cursor/mcp.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Cursor MCP servers',
      },
      {
        source: 'ignore/.aiignore',
        target: '.cursorignore',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Cursor ignore file',
      },
    ],
    gitignore: ['.cursor/rules', '.cursor/mcp.json', '.cursorignore', 'AGENTS.md'],
    mcp: {
      settingsFile: 'settings/cursor-mcp.json',
      key: 'mcpServers',
    },
    toolSpecificFiles: ['rules-cursor', 'settings/cursor-mcp.json'],
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    dirName: '.windsurf',
    docsUrl: 'https://docs.codeium.com/windsurf',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: '.windsurfrules',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Windsurf rules file (→ AI.md)',
      },
      {
        source: 'rules',
        target: '.windsurf/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Windsurf rules directory',
      },
      {
        source: 'workflows',
        target: '.windsurf/workflows',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Windsurf workflows directory',
      },
    ],
    gitignore: ['.windsurfrules', '.windsurf/rules', '.windsurf/workflows'],
    toolSpecificFiles: [],
  },
  {
    id: 'kiro',
    name: 'Kiro',
    dirName: '.kiro',
    docsUrl: 'https://kiro.dev/docs',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: '.kiro/steering/ai.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Kiro steering instructions (→ AI.md)',
      },
      {
        source: 'settings/kiro-mcp.json',
        target: '.kiro/settings/mcp.json',
        strategy: { type: 'file-symlink' },
        required: false,
        description: 'Kiro MCP servers',
      },
    ],
    gitignore: ['.kiro/steering/ai.md', '.kiro/settings/mcp.json'],
    mcp: {
      settingsFile: 'settings/kiro-mcp.json',
      key: 'mcpServers',
    },
    toolSpecificFiles: ['settings/kiro-mcp.json'],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    dirName: '.opencode',
    docsUrl: 'https://opencode.ai/docs',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: 'AGENTS.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'OpenCode instructions (→ AI.md)',
      },
      {
        source: 'commands',
        target: '.opencode/command',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'OpenCode custom commands',
      },
    ],
    gitignore: ['AGENTS.md', '.opencode/command'],
    toolSpecificFiles: [],
  },
  {
    id: 'zed',
    name: 'Zed',
    dirName: '.zed',
    docsUrl: 'https://zed.dev/docs/ai',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: '.rules',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Zed project rules (→ AI.md)',
      },
    ],
    gitignore: ['.rules'],
    toolSpecificFiles: [],
  },
  {
    id: 'cline',
    name: 'Cline / Roo Code',
    dirName: '.clinerules',
    docsUrl: 'https://docs.cline.bot',
    optional: true,
    links: [
      {
        source: 'AI.md',
        target: '.clinerules/AI.md',
        strategy: { type: 'file-symlink' },
        required: true,
        description: 'Cline / Roo rules (→ AI.md)',
      },
      {
        source: 'rules',
        target: '.clinerules/rules',
        strategy: { type: 'dir-symlink' },
        required: false,
        description: 'Cline / Roo rules directory',
      },
    ],
    gitignore: ['.clinerules/'],
    toolSpecificFiles: [],
  },
]

export function normalizeCustomTool(custom: CustomToolDefinition): ToolDefinition {
  return {
    id: custom.id,
    name: custom.name,
    dirName: custom.dirName || `.${custom.id}`,
    docsUrl: custom.docsUrl || '(custom)',
    optional: true,
    links: custom.links.map((l) => ({
      source: l.source,
      target: l.target,
      strategy: { type: l.type === 'dir' ? 'dir-symlink' : 'file-symlink' },
      required: l.required ?? false,
      description: l.description || `${custom.name} (${l.target})`,
    })),
    gitignore: custom.gitignore ?? custom.links.map((l) => l.target),
    mcp: custom.mcp,
    toolSpecificFiles: [],
  }
}

/**
 * Look up a core built-in tool by ID.
 */
export function getToolById(id: string): ToolDefinition | undefined {
  return TOOL_REGISTRY.find((t) => t.id === id)
}

/**
 * Resolve any tool by ID across: customTools -> core TOOL_REGISTRY -> OPTIONAL_TOOL_REGISTRY.
 */
export function resolveTool(
  id: string,
  customTools?: CustomToolDefinition[]
): ToolDefinition | undefined {
  if (customTools) {
    const custom = customTools.find((t) => t.id === id)
    if (custom) return normalizeCustomTool(custom)
  }
  return (
    TOOL_REGISTRY.find((t) => t.id === id) ??
    OPTIONAL_TOOL_REGISTRY.find((t) => t.id === id)
  )
}

export function getAllToolIds(): string[] {
  return TOOL_REGISTRY.map((t) => t.id)
}

export function getAllAvailableTools(customTools?: CustomToolDefinition[]): ToolDefinition[] {
  const custom = (customTools ?? []).map(normalizeCustomTool)
  return [...TOOL_REGISTRY, ...OPTIONAL_TOOL_REGISTRY, ...custom]
}

export function isValidToolId(id: string): boolean {
  return TOOL_REGISTRY.some((t) => t.id === id)
}

export function isKnownToolId(id: string, customTools?: CustomToolDefinition[]): boolean {
  return Boolean(resolveTool(id, customTools))
}

export function getToolChoices(): { name: string; value: string; checked: boolean }[] {
  return TOOL_REGISTRY.map((t) => ({
    name: t.name,
    value: t.id,
    checked: true,
  }))
}

export function getGitignoreEntries(
  toolIds: string[],
  customTools?: CustomToolDefinition[]
): string[] {
  const entries = new Set<string>()
  for (const id of toolIds) {
    const tool = resolveTool(id, customTools)
    if (tool) {
      for (const entry of tool.gitignore) {
        entries.add(entry)
      }
    }
  }
  return Array.from(entries)
}

export function getCommandTargets(
  toolIds?: string[],
  customTools?: CustomToolDefinition[]
): (ToolCommandConfig & { toolId: string })[] {
  const tools = toolIds
    ? toolIds.map((id) => resolveTool(id, customTools)).filter((t): t is ToolDefinition => Boolean(t))
    : TOOL_REGISTRY
  return tools
    .filter((t): t is ToolDefinition & { commands: ToolCommandConfig } => Boolean(t.commands))
    .map((t) => ({ ...t.commands, toolId: t.id }))
}

export function getMcpTargets(
  toolIds: string[],
  customTools?: CustomToolDefinition[]
): { settingsFile: string; key: 'mcpServers' | 'servers'; tools: string[] }[] {
  const map = new Map<string, { settingsFile: string; key: 'mcpServers' | 'servers'; tools: string[] }>()
  for (const id of toolIds) {
    const tool = resolveTool(id, customTools)
    if (!tool?.mcp) continue
    const existing = map.get(tool.mcp.settingsFile)
    if (existing) {
      existing.tools.push(id)
    } else {
      map.set(tool.mcp.settingsFile, {
        settingsFile: tool.mcp.settingsFile,
        key: tool.mcp.key,
        tools: [id],
      })
    }
  }
  return Array.from(map.values())
}
