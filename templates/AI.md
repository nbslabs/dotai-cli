# AI Instructions — {{projectName}}

> Single source of truth for all AI coding tools, managed by [dotai](https://github.com/nbslabs/dotai-cli).
> Edit this file — all linked tools stay in sync automatically.

---

## Workspace Context

- **Knowledge base**: Before exploring the codebase, check `.ai/knowledge/INDEX.md`, `gotchas.md`, and `patterns.md` (if initialized).
- **Coding rules**: Follow all rules in `.ai/rules/` (`alwaysApply: true` rules apply on every request).

---

## Project Overview

{{projectDescription}}

## Architecture

<!-- Describe the high-level architecture. Be specific — vague descriptions cause hallucination. -->
<!-- Example:
- src/api/       — REST API routes
- src/services/  — Business logic layer
- src/utils/     — Shared helper functions
-->

## Tech Stack

<!-- List major technologies with versions. -->

## Coding Conventions

- Follow existing patterns in the codebase — do not introduce new patterns without asking
- Use descriptive variable and function names
- Write small, focused functions that do one thing
- Add comments only for non-obvious logic
- Never commit secrets, API keys, or credentials

## Key Commands

<!-- List exact project commands (install, dev, build, test, lint). -->

## Important Constraints

<!-- List hard rules the AI must NEVER violate. -->

## Common Pitfalls

<!-- Document non-obvious gotchas in this codebase. -->
