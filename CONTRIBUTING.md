# Contributing to dotai

Thank you for your interest in contributing to **dotai**! This guide covers local development, adding new AI tools, editing templates, and running tests across platforms.

## Prerequisites

- **Node.js >= 22**
- **git**

## Local Setup

```bash
git clone https://github.com/nbslabs/dotai-cli.git
cd dotai-cli
npm install
npm run lint    # TypeScript type-check (tsc --noEmit)
npm run build   # Bundle CLI to dist/index.js (tsup)
npm test        # Run full unit + CLI integration test suite (Vitest)
```

> **Windows contributors:** You do **not** need Administrator privileges or Windows Developer Mode to run `npm test`. `dotai` automatically tests its NTFS junction + hardlink/copy fallback chain on standard Windows accounts. If you have Developer Mode enabled, native relative file symlinks are tested as well.

## Adding Support for a New AI Tool

All tool metadata lives in a single source of truth: [`src/core/registry.ts`](src/core/registry.ts).

1. Add a `ToolDefinition` entry to `OPTIONAL_TOOL_REGISTRY` (or `TOOL_REGISTRY` for core tools) specifying:
   - `id`, `name`, `dirName`, `docsUrl`
   - `links`: mappings from `.ai/<source>` to the tool's native target path
   - `globalLinks` (optional): user-level mappings for `dotai init --global` (`~/.ai/`)
   - `commands` (optional): directory, extension, and format if the tool uses slash commands/prompts
   - `mcp` (optional): settings file path and JSON key (`mcpServers` or `servers`)
   - `gitignore`: entries to ignore in git
2. If the tool requires a custom compiled rule/command format, add an emitter in [`src/core/compiler.ts`](src/core/compiler.ts).
3. Add tests in `tests/registry.test.ts` (and `tests/compiler.test.ts` if applicable).
4. Regenerate docs so `docs/TOOL_MAPPINGS.md` and `README.md` stay in sync:
   ```bash
   npm run docs:generate
   ```

## Adding or Editing Templates

All scaffold, knowledge, and SDD templates live as plain files under [`templates/`](templates/) (loaded at runtime by [`src/core/templates.ts`](src/core/templates.ts)):

- `templates/AI.md`, `templates/DOTAI.md` — core instructions & reference
- `templates/rules/`, `templates/commands/`, `templates/commands-gemini/`, `templates/prompts/`, `templates/workflows/` — starter files
- `templates/knowledge/` — knowledge skeleton & `/learn` skill/commands
- `templates/sdd/` — SDD v2 skills (`sdd-*-skill.md`), README, `idea.md`, `spec.md`
- JSON settings files are generated programmatically via `JSON.stringify` in [`src/core/scaffold.ts`](src/core/scaffold.ts) to guarantee valid, portable JSON on all OSes.

## UI Annotate Chrome Extension Assets

The Chrome MV3 extension lives in [`assets/ui-annotate/extension/`](assets/ui-annotate/extension/). Keep the `"key"` field in `manifest.json` unchanged — it pins the extension ID (`ckdjpfjajiehcpokmcddlllgjconilje`) checked by the local bridge's CORS/Origin guard.

## Keeping Docs in Sync

Whenever you add or change a CLI command, option, or tool mapping, run:

```bash
npm run docs:generate
```

This regenerates [`docs/CLI_REFERENCE.md`](docs/CLI_REFERENCE.md), [`docs/TOOL_MAPPINGS.md`](docs/TOOL_MAPPINGS.md), and the generated tables in [`README.md`](README.md).

## Pull Request Checklist

- [ ] `npm run lint` passes with zero TypeScript errors
- [ ] `npm run build && npm test` passes locally
- [ ] `npm run docs:generate` run if commands or tools changed
- [ ] New behavior is covered by unit or CLI integration tests
