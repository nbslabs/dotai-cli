# dotai CLI Reference

> Auto-generated from live yargs CLI metadata via `npm run docs:generate`. Do not edit by hand.

## Global Options

| Flag | Description |
|---|---|
| `--cwd <dir>` | Run as if started in this directory |
| `-g, --global` | Target user-level `~/.ai/` configuration |
| `-q, --quiet` | Suppress non-essential output |
| `--json` | Output machine-readable JSON where supported |
| `-v, --version` | Show version number |
| `-h, --help` | Show help |

## Top-Level Commands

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

## `dotai mcp`

| Subcommand | Description |
|---|---|
| `dotai mcp add <name>` | Add an MCP server to all enabled tool settings files |
| `dotai mcp remove <name>` | Remove an MCP server from all tool settings files |
| `dotai mcp list` | List all configured MCP servers across tool settings |
| `dotai mcp test <name>` | Spawn a configured stdio MCP server and verify initialize + tools/list |

## `dotai skill`

| Subcommand | Description |
|---|---|
| `dotai skill add <name>` | Create a new skill package or install one with --from <local-or-github> |
| `dotai skill remove <name>` | Remove a skill package |
| `dotai skill list` | List all skill packages |

## `dotai rule`

| Subcommand | Description |
|---|---|
| `dotai rule add <name>` | Create a new rule file |
| `dotai rule remove <name>` | Remove a rule file |
| `dotai rule list` | List all rule files |

## `dotai cmd`

| Subcommand | Description |
|---|---|
| `dotai cmd add <name>` | Create a new slash command across all enabled tool formats |
| `dotai cmd remove <name>` | Remove a slash command from all formats |
| `dotai cmd list` | List all slash commands across all formats |

## `dotai config`

| Subcommand | Description |
|---|---|
| `dotai config get <key>` | Get a config value |
| `dotai config set <key> <value>` | Set a config value (aiDir safely relocates and re-links) |
| `dotai config show` | Show the full .dotai.json configuration |

## `dotai sdd`

| Subcommand | Description |
|---|---|
| `dotai sdd init` | Initialize the SDD v2 toolkit (works with or without dotai init) |
| `dotai sdd new <feature-name>` | Create a new SDD v2 feature with state.json (supports --track and --branch) |
| `dotai sdd approve <feature-name> [gate]` | Approve a human review gate (spec | plan | review) in state.json |
| `dotai sdd validate [feature-name]` | Validate REQ coverage, task criteria/tests, and dependency cycles |
| `dotai sdd archive <feature-name>` | Move a completed feature into .ai/sdd/_archive/ |
| `dotai sdd migrate [feature-name]` | Migrate legacy 8-phase SDD features into v2 single-file tasks + state.json |
| `dotai sdd list` | List SDD features and their current phase |
| `dotai sdd status [feature-name]` | Show detailed 5-phase status and gate approvals for an SDD feature |
| `dotai sdd next [feature-name]` | Show the exact next CLI or /sdd command for a feature |
| `dotai sdd remove <feature-name>` | Remove an SDD feature and all its artifacts |

## `dotai knowledge`

| Subcommand | Description |
|---|---|
| `dotai knowledge init` | Initialize knowledge base with directory structure, AI skills, and /learn commands |
| `dotai knowledge serve` | Start MCP server for agent tool access |
| `dotai knowledge status` | Show knowledge base health |
| `dotai knowledge lint` | Flag stale file references and duplicate entries in .ai/knowledge/ |
| `dotai knowledge compact` | Deduplicate repeated entries and tidy formatting across .ai/knowledge/ |
| `dotai knowledge clean` | Delete knowledge base for fresh start |

## `dotai hooks`

| Subcommand | Description |
|---|---|
| `dotai hooks install` | Install post-checkout and post-merge git hooks to auto-sync links |
| `dotai hooks remove` | Remove dotai-managed git hooks |
| `dotai hooks status` | Check whether dotai git hooks are installed |

## `dotai pack`

| Subcommand | Description |
|---|---|
| `dotai pack add <source>` | Add a preset pack to .dotai.json `extends` and apply it (local path or github:owner/repo[/path][@ref]) |
| `dotai pack sync` | Pull and apply all presets configured in .dotai.json `extends` |
| `dotai pack export [dir]` | Package your .ai/ rules, skills, commands, and MCP config into a shareable preset pack |
