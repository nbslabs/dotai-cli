---
description: Persist a codebase discovery to .ai/knowledge/
argument-hint: "<finding>"
---

# /remember

Persist a non-obvious discovery about the codebase to `.ai/knowledge/` so future sessions benefit immediately.

Finding to persist: $ARGUMENTS

## How to persist

1. **MCP tool (preferred)**: Call `knowledge_append` with:
   - `target`: `"gotchas"` (edge cases, bugs, do-not rules) or `"patterns"` (recurring patterns)
   - `module`: module name if specific to one module
   - `finding`: specific, under 3 sentences, citing files/functions and explaining WHY
2. **Direct file edit (fallback)**: Append to `.ai/knowledge/gotchas.md`, `patterns.md`, or `modules/<name>.md`.

Do not persist things already documented or trivially obvious from code.
