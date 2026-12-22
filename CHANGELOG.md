# Changelog

All notable changes to this project will be documented in this file.

## [4.0.0] - 2026-12-22

### Added
- **UI Annotate (`dotai annotate`)** — Built-in Node.js bridge (`127.0.0.1:4519`, no Python required) and bundled Chrome MV3 extension for marking UI changes directly on running web pages and sending batches + screenshots to Claude Code, Antigravity, Gemini CLI, or Copilot. Single developer-facing command (`dotai annotate` / `--off`), works both inside dotai projects and standalone without `dotai init` (per-project or `--global`), with `.dotai.json` / `.ui-annotate.json` `rebuild` support and `doctor`/`status`/`check` integration.
- **SDD v2 (5 phases, 3 gates, 1 `/sdd` command)** — Streamlined Spec-Driven Development with `Specify → Plan → Build → Review → Close`, scale-adaptive tracks (`quick`, `standard`, `strict`), enforced human approval gates (`dotai sdd approve`), `state.json` tracking, `dotai sdd validate`, `dotai sdd next`, `dotai sdd archive`, `dotai sdd migrate`, `--branch`, and standalone support without `dotai init`.
- **Write-once compiler (`dotai build`)** — Author commands in `.ai/commands/*.md` and rules in `.ai/rules/*.md` once and compile to Gemini `.toml`, Copilot `.prompt.md` & `.instructions.md` (`applyTo`), Antigravity workflows, and Cursor `.mdc`. Auto-runs on `link`, `sync`, and `watch`.
- **CI drift detection & git hooks** — `dotai check` (links, compiled drift, JSON validity, literal secret scan, SDD validation, token budget), `dotai hooks install|remove|status`, and reusable GitHub Action (`action/action.yml`).
- **Live watcher (`dotai watch`)** — Watches `.ai/` for changes, recompiles tool formats, and refreshes links/copies automatically.
- **Stack auto-detection (`dotai init --detect`)** — Inspects project config files and `.gitignore` to pre-fill `AI.md` and `.aiignore`.
- **Shareable presets & packs** — `extends` in `.dotai.json`, `dotai pack add|sync|export`, and `dotai skill add <name> --from <local|github:...>`.
- **Import & Eject** — `dotai import` migrates existing `.claude`, `.gemini`, `.github`, `.cursor`, `.windsurfrules`, and MCP configs into `.ai/`; `dotai eject` materializes clean standalone files with zero lock-in.
- **Pluggable tool registry** — Optional community tools (`codex`, `cursor`, `windsurf`, `kiro`, `opencode`, `zed`, `cline`) and custom tools via `"customTools"` in `.dotai.json`.
- **Global & monorepo support** — `dotai init --global` (`~/.ai/`), `dotai init --package <path>`, and `dotai status --recursive`.
- **Developer-experience upgrades** — No-arg `dotai` status summary, `dotai stats` token estimator, `dotai mcp test <name>`, passthrough `mcp add -- <cmd>`, env secret placeholders/warnings, `dotai doctor --env`, `dotai knowledge lint/compact`, `dotai completion`, global `--cwd`/`--quiet`/`--json`/`--global`, and non-blocking update notifier.
- **Generated docs & contributor guides** — `npm run docs:generate` (`docs/TOOL_MAPPINGS.md`, `docs/CLI_REFERENCE.md`, README sync), `CONTRIBUTING.md`, GitHub issue templates, and 3-OS CI matrix.

### Fixed
- **Windows compatibility** — Fixed invalid JSON caused by unescaped Windows paths in generated settings, added automatic NTFS hardlink/copy fallback when file symlinks fail (`EPERM`), fixed honest `init` output, and fixed `split('/')` path bugs.
- **Shared-target safety** — Reference-counted `LinkPlanner` prevents `dotai remove` / `dotai sync` from unlinking shared files (`GEMINI.md`, `.gemini/settings.json`) still needed by another configured tool.
- **MCP security & protocol** — Added path traversal validation on `knowledge_get_module`, `knowledge_append`, and `knowledge_explore`; added `.gitignore` filtering, `offset` pagination, section-ranked `knowledge_query`, git-blended `knowledge_recent_changes`, protocol version negotiation, and `ping`.
- **CLI correctness** — Fixed `init --dry-run` (no longer writes files), fixed `--no-link` / `--no-backup` / `--no-restore`, fixed Gemini `/learn` TOML schema, separated `/remember` vs `/learn`, routed errors to `stderr`, fixed clean `--json` output, added CI exit codes, and used scoped `npx -y @nbslabs/dotai`.

### Changed
- **Requires Node.js >= 22** (Node 18 and 20 are EOL).
- **Externalized templates** to `templates/` and added `.ai/.dotai-manifest.json` SHA-256 tracking so `dotai upgrade` auto-updates untouched templates without noisy manual reviews.
- **Shrunk `AI.md` token footprint** (~486 always-loaded tokens total) by moving verbose knowledge instructions to an on-demand rule.

## [3.1.0] - 2026-04-30

### Added
- Resource management CLI commands: `dotai mcp`, `dotai skill`, `dotai rule`, `dotai cmd`, and `dotai config`.
- `dotai sdd remove <name>` for deleting SDD features.
- Built-in `/git-stage-commit` slash command across all core tools.

### Changed
- Simplified `dotai knowledge` to an AI-driven workflow (`init`, `serve`, `status`, `clean`); removed `scan`, `update`, `watch`, `hook`, and `append`.
- `dotai upgrade` added obsolete scaffold file cleanup.

## [3.0.1] - 2026-04-20

### Fixed
- Fixed `dotai remove --purge` for Antigravity, symlink directory inference, `findProjectRoot` parent traversal, and light-mode diagram contrast in docs.
- Made missing SDD skill files auto-fixable in `dotai doctor --fix`.

## [3.0.0] - 2026-04-16

### Added
- Initial Spec-Driven Development (SDD) Toolkit (`dotai sdd init`, `new`, `list`, `status`).
- `dotai upgrade` command for migrating `.ai/` scaffold files.

### Changed
- Focused default tool registry on Claude Code, Gemini CLI, GitHub Copilot, and Antigravity.

## [2.0.0] - 2026-04-02

### Added
- Persistent `.ai/knowledge/` codebase memory layer and stdio MCP server (`dotai knowledge serve`).

## [1.0.0] - 2026-03-20

### Added
- Initial release of `@nbslabs/dotai` with `.ai/` scaffolding and cross-tool symlinking (`init`, `link`, `unlink`, `status`, `add`, `remove`, `list`, `sync`, `doctor`).
