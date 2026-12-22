---
description: Persistent knowledge base usage and auto-persist workflow
alwaysApply: false
---

# Knowledge Base Workflow

When the `.ai/knowledge/` directory or `dotai-knowledge` MCP server is available:

1. Check `INDEX.md`, `gotchas.md`, and `patterns.md` before exploring unfamiliar modules.
2. When you discover a non-obvious gotcha, hidden dependency, or recurring pattern not already documented, persist it via `knowledge_append` (or append directly to `.ai/knowledge/gotchas.md` or `patterns.md`).
3. Keep findings concise (under 3 sentences), cite file/function names, and explain WHY. Do not persist trivial facts already obvious from code.

## MCP Tools

- `knowledge_query` — search knowledge files by keyword
- `knowledge_get_module` / `knowledge_list_modules` — inspect indexed modules
- `knowledge_recent_changes` — read recent changelog entries
- `knowledge_append` — persist a discovery (gotchas, patterns, or module)
- `knowledge_explore` — read source files for analysis
- `knowledge_populate_ai_md` — update project sections of `AI.md`
