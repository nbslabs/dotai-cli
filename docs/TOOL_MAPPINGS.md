# How dotai Maps to Each AI Tool

> Auto-generated from `src/core/registry.ts` via `npm run docs:generate`. Do not edit by hand.

## Core Tools (Enabled by Default)

| ID | Tool | Native Dir | Command Format | MCP Config |
|---|---|---|---|---|
| `claude` | [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | `.claude` | `.ai/commands/*.md` | `.ai/settings/claude-mcp.json` (`mcpServers`) |
| `gemini` | [Gemini CLI](https://github.com/google-gemini/gemini-cli) | `.gemini` | `.ai/commands-gemini/*.toml` | `.ai/settings/gemini.json` (`mcpServers`) |
| `copilot` | [GitHub Copilot](https://docs.github.com/en/copilot) | `.github` | `.ai/prompts/*.prompt.md` | `.ai/settings/copilot-mcp.json` (`servers`) |
| `antigravity` | [Antigravity](https://github.com/google-gemini/gemini-cli) | `.gemini` | `.ai/workflows/*.md` | `.ai/settings/gemini.json` (`mcpServers`) |

## Optional Community Tools (`dotai add <id>`)

| ID | Tool | Native Dir | MCP Config |
|---|---|---|---|
| `codex` | [OpenAI Codex CLI](https://github.com/openai/codex) | `.codex` | — |
| `cursor` | [Cursor](https://docs.cursor.com) | `.cursor` | `.ai/settings/cursor-mcp.json` (`mcpServers`) |
| `windsurf` | [Windsurf](https://docs.codeium.com/windsurf) | `.windsurf` | — |
| `kiro` | [Kiro](https://kiro.dev/docs) | `.kiro` | `.ai/settings/kiro-mcp.json` (`mcpServers`) |
| `opencode` | [OpenCode](https://opencode.ai/docs) | `.opencode` | — |
| `zed` | [Zed](https://zed.dev/docs/ai) | `.zed` | — |
| `cline` | [Cline / Roo Code](https://docs.cline.bot) | `.clinerules` | — |

## Detailed Per-Tool Link Mappings

### Claude Code (`claude`)

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `CLAUDE.md` | Yes | Claude Code instructions file (→ AI.md) |
| `.ai/settings/claude.json` | `.claude/settings.json` | No | Claude Code settings |
| `.ai/settings/claude-mcp.json` | `.mcp.json` | No | Claude Code project MCP servers |
| `.ai/commands` | `.claude/commands` | No | Claude custom slash commands |
| `.ai/skills` | `.claude/skills` | No | Claude skill packages |
| `.ai/rules` | `.claude/rules` | No | Claude coding rules directory |
| `.ai/knowledge` | `.claude/knowledge` | No | Persistent codebase knowledge base |

**Global mode (`--global`, `~/.ai/`):**

- `~/.ai/AI.md` → `~/.claude/CLAUDE.md`
- `~/.ai/commands` → `~/.claude/commands`
- `~/.ai/skills` → `~/.claude/skills`

**Gitignore entries:** `.claude/`, `CLAUDE.md`, `.mcp.json`

### Gemini CLI (`gemini`)

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `GEMINI.md` | Yes | Gemini CLI context file (→ AI.md) |
| `.ai/settings/gemini.json` | `.gemini/settings.json` | No | Gemini CLI settings |
| `.ai/commands-gemini` | `.gemini/commands` | No | Gemini custom commands (.toml format) |
| `.ai/skills` | `.gemini/skills` | No | Gemini CLI skill packages |
| `.ai/ignore/.aiignore` | `.geminiignore` | No | Gemini ignore file |
| `.ai/rules` | `.gemini/rules` | No | Gemini coding rules directory |
| `.ai/knowledge` | `.gemini/knowledge` | No | Persistent codebase knowledge base |

**Global mode (`--global`, `~/.ai/`):**

- `~/.ai/AI.md` → `~/.gemini/GEMINI.md`
- `~/.ai/commands-gemini` → `~/.gemini/commands`
- `~/.ai/skills` → `~/.gemini/skills`

**Gitignore entries:** `.gemini/`, `GEMINI.md`, `.geminiignore`

### GitHub Copilot (`copilot`)

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `.github/copilot-instructions.md` | Yes | Copilot instructions file (→ AI.md) |
| `.ai/settings/copilot-mcp.json` | `.vscode/mcp.json` | No | VS Code / Copilot MCP servers |
| `.ai/instructions` | `.github/instructions` | No | Copilot path-specific instructions |
| `.ai/prompts` | `.github/prompts` | No | Copilot prompt files |
| `.ai/skills` | `.github/skills` | No | Copilot skill packages |
| `.ai/knowledge` | `.github/knowledge` | No | Persistent codebase knowledge base |

**Gitignore entries:** `.github/copilot-instructions.md`, `.github/instructions`, `.github/prompts`, `.github/skills`, `.github/knowledge`, `.vscode/mcp.json`

### Antigravity (`antigravity`)

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `GEMINI.md` | Yes | Antigravity instructions file (→ AI.md) |
| `.ai/AI.md` | `AGENTS.md` | No | Antigravity AGENTS.md cross-tool standard (→ AI.md) |
| `.ai/settings/gemini.json` | `.gemini/settings.json` | No | Antigravity settings |
| `.ai/rules` | `.agents/rules` | No | Antigravity rules directory |
| `.ai/workflows` | `.agents/workflows` | No | Antigravity workflows directory |
| `.ai/skills` | `.agents/skills` | No | Antigravity skill packages |
| `.ai/knowledge` | `.gemini/knowledge` | No | Persistent codebase knowledge base |

**Global mode (`--global`, `~/.ai/`):**

- `~/.ai/AI.md` → `~/.gemini/GEMINI.md`
- `~/.ai/skills` → `~/.agents/skills`

**Gitignore entries:** `.agents/`, `AGENTS.md`, `.gemini/`, `GEMINI.md`

### OpenAI Codex CLI (`codex`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `AGENTS.md` | Yes | Codex CLI instructions file (→ AI.md) |
| `.ai/skills` | `.codex/skills` | No | Codex skill packages |

**Global mode (`--global`, `~/.ai/`):**

- `~/.ai/AI.md` → `~/.codex/AGENTS.md`

**Gitignore entries:** `AGENTS.md`, `.codex/`

### Cursor (`cursor`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `AGENTS.md` | Yes | Cursor AGENTS.md instructions (→ AI.md) |
| `.ai/rules-cursor` | `.cursor/rules` | No | Cursor .mdc rules directory (compiled by dotai build) |
| `.ai/settings/cursor-mcp.json` | `.cursor/mcp.json` | No | Cursor MCP servers |
| `.ai/ignore/.aiignore` | `.cursorignore` | No | Cursor ignore file |

**Gitignore entries:** `.cursor/rules`, `.cursor/mcp.json`, `.cursorignore`, `AGENTS.md`

### Windsurf (`windsurf`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `.windsurfrules` | Yes | Windsurf rules file (→ AI.md) |
| `.ai/rules` | `.windsurf/rules` | No | Windsurf rules directory |
| `.ai/workflows` | `.windsurf/workflows` | No | Windsurf workflows directory |

**Gitignore entries:** `.windsurfrules`, `.windsurf/rules`, `.windsurf/workflows`

### Kiro (`kiro`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `.kiro/steering/ai.md` | Yes | Kiro steering instructions (→ AI.md) |
| `.ai/settings/kiro-mcp.json` | `.kiro/settings/mcp.json` | No | Kiro MCP servers |

**Gitignore entries:** `.kiro/steering/ai.md`, `.kiro/settings/mcp.json`

### OpenCode (`opencode`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `AGENTS.md` | Yes | OpenCode instructions (→ AI.md) |
| `.ai/commands` | `.opencode/command` | No | OpenCode custom commands |

**Gitignore entries:** `AGENTS.md`, `.opencode/command`

### Zed (`zed`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `.rules` | Yes | Zed project rules (→ AI.md) |

**Gitignore entries:** `.rules`

### Cline / Roo Code (`cline`) *(optional)*

| Source in `.ai/` | Linked Target | Required | Description |
|---|---|---|---|
| `.ai/AI.md` | `.clinerules/AI.md` | Yes | Cline / Roo rules (→ AI.md) |
| `.ai/rules` | `.clinerules/rules` | No | Cline / Roo rules directory |

**Gitignore entries:** `.clinerules/`

## Custom Tools

Define your own tool mappings in `.dotai.json` under `"customTools"`:

```json
{
  "customTools": [
    {
      "id": "my-agent",
      "name": "My Internal Agent",
      "links": [{ "source": "AI.md", "target": "MYAGENT.md", "required": true }]
    }
  ]
}
```
