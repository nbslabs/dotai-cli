<p align="center">
  <h1 align="center">dotai</h1>
  <p align="center"><strong>One <code>.ai/</code> folder. All your AI tools. Always in sync. Always in context.</strong></p>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nbslabs/dotai"><img src="https://img.shields.io/npm/v/@nbslabs/dotai.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@nbslabs/dotai"><img src="https://img.shields.io/npm/dm/@nbslabs/dotai.svg" alt="npm downloads"></a>
  <a href="https://github.com/nbslabs/dotai-cli/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg" alt="node version"></a>
</p>

---

AI coding tools each expect their own config directory — `.claude/`, `.gemini/`, `.github/`, `.agents/`, `.cursor/`, `.codex/`. **dotai** creates a single `.ai/` directory as your source of truth, compiles canonical commands and rules into each tool's native format, and keeps everything linked and verified.

Edit one file. Every tool stays in sync.

## Quick Start

```bash
# Install globally (Node.js >= 22)
npm install -g @nbslabs/dotai

# Initialize in your project (auto-detects stack & scripts)
cd your-project
dotai init --detect

# Or restore from an existing .dotai.json after cloning
dotai init
```

Run `dotai` with no arguments at any time to see project health and the suggested next step.

## Highlights

- **Write once, compile per tool (`dotai build`)** — Author commands in `.ai/commands/*.md` and rules in `.ai/rules/*.md` once; `dotai build` generates Gemini `.toml`, Copilot `.prompt.md` & `.instructions.md` (`applyTo`), Antigravity workflows, and Cursor `.mdc`.
- **Works out of the box on Windows** — Automatic link mode (`auto`) uses NTFS junctions for directories and falls back from file symlinks to NTFS hardlinks (zero drift, no Developer Mode or admin required) or managed copies (`--mode copy`).
- **CI drift detection & git hooks (`dotai check`, `dotai hooks`)** — Catch broken links, stale compiled outputs, invalid JSON, leaked literal secrets, SDD coverage gaps, and context token bloat in CI or via reusable [GitHub Action](action/action.yml).
- **SDD v2 (5 Phases, 3 Gates, 1 `/sdd` Command)** — Streamlined Spec-Driven Development with scale-adaptive tracks (`quick`, `standard`, `strict`), enforced `state.json` approval gates (`dotai sdd approve`), deterministic validation (`dotai sdd validate`), and single-file tasks. Works with or without `dotai init`.
- **UI Annotate (`dotai annotate`)** — Mark UI changes right on a running page in Chrome (comment, area, inline text + screenshots) and click **Send to agent** — built-in Node.js bridge (no Python required), works with Claude, Antigravity, Gemini, and Copilot, with or without `dotai init` (including `--global`).
- **Shareable Presets & Packs (`extends`, `dotai pack`)** — Share org-wide rules, skills, commands, and MCP baselines across repos, or install community skills with `dotai skill add <name> --from <local|github:owner/repo/path>`.
- **Migrate in or eject out (`dotai import`, `dotai eject`)** — Import existing `.claude`, `.gemini`, `.github`, `.cursor`, `.windsurfrules`, and `.mcp.json` setups, or eject to clean standalone files with zero lock-in.
- **Global & Monorepo Support** — `dotai init --global` for personal `~/.ai/` configs, and `dotai init --package apps/web` + `dotai status --recursive` for monorepos.

## Supported Tools

<!-- BEGIN GENERATED:TOOLS -->
| ID | Tool | Native Dir | What Gets Linked |
|---|---|---|---|
| `claude` | Claude Code | `.claude` | `CLAUDE.md`, `.claude/settings.json`, `.mcp.json`, `.claude/commands`, `.claude/skills`, `.claude/rules`, `.claude/knowledge` |
| `gemini` | Gemini CLI | `.gemini` | `GEMINI.md`, `.gemini/settings.json`, `.gemini/commands`, `.gemini/skills`, `.geminiignore`, `.gemini/rules`, `.gemini/knowledge` |
| `copilot` | GitHub Copilot | `.github` | `.github/copilot-instructions.md`, `.vscode/mcp.json`, `.github/instructions`, `.github/prompts`, `.github/skills`, `.github/knowledge` |
| `antigravity` | Antigravity | `.gemini` | `GEMINI.md`, `AGENTS.md`, `.gemini/settings.json`, `.agents/rules`, `.agents/workflows`, `.agents/skills`, `.gemini/knowledge` |

**Optional community tools** (`dotai add <id>`): `codex`, `cursor`, `windsurf`, `kiro`, `opencode`, `zed`, `cline`, plus custom tools via `"customTools"` in `.dotai.json`. See [docs/TOOL_MAPPINGS.md](docs/TOOL_MAPPINGS.md) for the full map.
<!-- END GENERATED:TOOLS -->

## Commands

<!-- BEGIN GENERATED:COMMANDS -->
| Command | Description |
|---|---|
| `dotai` | Show project summary and suggested next step [default] |
| `dotai init` | Initialize .ai/ directory and create .dotai.json (supports --detect, --global, --package) |
| `dotai link [tools..]` | Create links for one or all tools |
| `dotai unlink [tools..]` | Remove links for one or all tools |
| `dotai status` | Show the current state of all links (supports --recursive for monorepos) |
| `dotai add <tool>` | Add a new tool to an already-initialized project |
| `dotai remove <tool>` | Remove a tool from the project config and clean up links |
| `dotai list` | List all supported tools and their status |
| `dotai sync` | Re-evaluate and repair all links |
| `dotai build` | Compile canonical .ai/commands/ and .ai/rules/ into native tool formats |
| `dotai check` | CI & pre-commit drift check (links, compiled files, JSON, secrets, token budget) |
| `dotai hooks <subcommand>` | Install or manage git hooks that keep dotai links synced automatically |
| `dotai watch` | Watch .ai/ for changes, rebuild compiled tool formats, and keep links/copies synced |
| `dotai doctor` | Diagnose and optionally auto-fix all problems |
| `dotai stats` | Show estimated context token footprint for always-loaded AI files |
| `dotai pack <subcommand>` | Manage shareable preset packs (`extends`) and export your .ai/ setup |
| `dotai import` | Import existing native configs (.claude, .gemini, .github, .cursor, .windsurfrules, .mcp.json) into .ai/ |
| `dotai eject` | Replace all dotai links with standalone real copies and remove .dotai.json (no lock-in) |
| `dotai knowledge <subcommand>` | Manage persistent codebase knowledge base |
| `dotai sdd <subcommand>` | Spec-Driven Development v2 toolkit (5 phases, 3 gates, 1 /sdd command) |
| `dotai annotate` | Set up UI Annotate in this project or standalone/globally (or show live status) |
| `dotai upgrade` | Update .ai/ scaffold files to the latest dotai templates |
| `dotai mcp <subcommand>` | Manage and test MCP server configurations across all enabled tools |
| `dotai skill <subcommand>` | Manage reusable skill packages in .ai/skills/ |
| `dotai rule <subcommand>` | Manage coding rules in .ai/rules/ |
| `dotai cmd <subcommand>` | Manage custom slash commands across all enabled tools |
| `dotai config <subcommand>` | View and modify .dotai.json settings |
| `dotai completion` | Generate shell completion script (bash/zsh) |
<!-- END GENERATED:COMMANDS -->

See [docs/CLI_REFERENCE.md](docs/CLI_REFERENCE.md) for all subcommands and global flags (`--cwd`, `-g/--global`, `-q/--quiet`, `--json`).

## Write-Once Commands & Rules (`dotai build`)

Write a slash command once in `.ai/commands/deploy.md`:

```markdown
---
description: Guide through deployment
args: "<env>"
tools: [claude, gemini, copilot, antigravity]
---

Run tests, build, then deploy to $ARGUMENTS.
```

Run `dotai build` (also runs automatically on `dotai link`, `dotai sync`, and `dotai watch`):
- Translates `$ARGUMENTS` ↔ `{{args}}` ↔ `${input:args:<env>}`
- Compiles `.ai/rules/*.md` (`alwaysApply` / `globs`) into Copilot `.ai/instructions/*.instructions.md` and Cursor `.ai/rules-cursor/*.mdc`
- Use `dotai build --check` in CI to fail on stale generated files

## Spec-Driven Development (SDD v2)

SDD v2 streamlines spec-traced AI development into **5 phases**, **3 human gates**, and **1 `/sdd` router command**:

```
Phase 1: Specify  → Clarify Q&A + spec.md (REQ-001 IDs)   ── Gate: dotai sdd approve <name> spec
Phase 2: Plan     → design.md + single-file tasks/*.md    ── Gate: dotai sdd approve <name> plan
Phase 3: Build    → Per-task implement → test → verify → commit
Phase 4: Review   → git diff + REQ traceability matrix    ── Gate: dotai sdd approve <name> review
Phase 5: Close    → Update .ai/knowledge/ + ADR + archive
```

### Scale-Adaptive Tracks

| Track | Best for | Phases | Gates |
|---|---|---|---|
| `quick` | Bugfixes & small changes (≤ 3 tasks) | Specify-lite → Build → Close | 1 (`spec`) |
| `standard` | Typical features *(default)* | All 5 | 3 (`spec`, `plan`, `review`) |
| `strict` | Security-critical or regulated work | All 5 + independent verification | 3 + per task |

### Quick Start

```bash
dotai sdd init
dotai sdd new user-auth --track standard --branch
# Edit .ai/sdd/user-auth/idea.md, then inside your AI tool run:
#   /sdd user-auth
dotai sdd approve user-auth spec
dotai sdd validate user-auth
dotai sdd next user-auth
dotai sdd archive user-auth
```

Migrating from v3's 8-phase format? Run `dotai sdd migrate` to merge `.task.md` / `.plan.md` / `.evaluation.md` / `.result.md` into v2 single-file tasks + `state.json`.

## UI Annotate (Visual Browser-to-Agent Edits)

Point at a running page in Chrome instead of describing UI tweaks in prose. No Python required — dotai ships the Node.js bridge and Chrome MV3 extension out of the box.

```bash
# 1. Enable once per project (or choose it during `dotai init`)
dotai annotate

# 2. Load ~/.ui-annotate/extension in chrome://extensions (once per machine; printed above)

# 3. Inside your AI agent, run:
#    /ui-annotate
#    Then click the Chrome toolbar icon (or Alt+Shift+A), mark changes, and click "Send to agent".
```

- Run `dotai annotate` again anytime to check bridge, extension, listening sessions, and recent batches.
- Run `dotai annotate --off` to remove the skill/command from a project (batches in `~/.ui-annotate` are kept).
- Configure optional rebuild commands in `.dotai.json` under `"annotate": { "rebuild": ["npm run build"] }` (or `.ui-annotate.json`).
- Keep UI Annotate off production sites by adding `{"deny": ["*.example.com"]}` to `~/.ui-annotate/config.json`.

## Knowledge Base & MCP Server

```bash
dotai knowledge init      # Scaffold .ai/knowledge/, scan skill, and /learn
dotai knowledge lint      # Flag stale file paths & duplicate entries
dotai knowledge compact   # Deduplicate repeated entries
dotai knowledge status    # Show knowledge base health
```

- Use `/learn` in your AI tool for a deep codebase scan, or `/remember <finding>` to persist a single discovery.
- MCP config is automatically written as valid, portable JSON for Claude (`.mcp.json`), Gemini/Antigravity (`.gemini/settings.json`), and Copilot (`.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "dotai-knowledge": {
      "command": "npx",
      "args": ["-y", "@nbslabs/dotai", "knowledge", "serve", "--stdio"]
    }
  }
}
```

Test any configured MCP server from the terminal:

```bash
dotai mcp add github -e GITHUB_TOKEN -- npx -y @modelcontextprotocol/server-github
dotai mcp test github
```

## Platform Support

| Platform | Default Link Strategy (`--mode auto`) | Notes |
|---|---|---|
| macOS / Linux | Relative symlinks (files & dirs) | Works out of the box |
| Windows 10/11 | NTFS junctions (dirs) + symlinks, falling back to NTFS hardlinks (same volume, zero drift) or managed copies | **No admin or Developer Mode required.** Use `--mode copy` for managed copies anywhere. |

Run `dotai doctor --env` to check Node/nvm PATH resolution, `npx`, Windows Developer Mode, and `git core.symlinks`.

## CI & Git Hooks

```bash
# Auto-sync links after git checkout / merge
dotai hooks install

# Run full CI gate (links, compiled drift, JSON, secrets, SDD validation, token budget)
dotai check
```

Or use the composite GitHub Action in `.github/workflows/`:

```yaml
- uses: nbslabs/dotai-cli/action@main
  with:
    budget: '4000'
```

## Development & Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, adding new AI tools, editing templates, and running `npm run docs:generate`.

```bash
npm install
npm run lint     # tsc --noEmit
npm run build    # tsup bundle
npm test         # Vitest unit + CLI integration suite
```

## License

[MIT](LICENSE)
