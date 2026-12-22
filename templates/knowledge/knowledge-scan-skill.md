---
description: Deep codebase analysis and knowledge population skill
---

# Knowledge Scan Skill

You are performing a deep analysis of the project codebase. Your goal is to explore
every module, understand the architecture, and persist your findings to the knowledge
base so future sessions don't need to re-discover what you learn now.

## Instructions

1. **Read existing knowledge first** — check `.ai/knowledge/INDEX.md`, `gotchas.md`,
   `patterns.md`, and `modules/` to avoid duplicating what's already there.

2. **Explore the codebase systematically** — use `knowledge_explore` (MCP) or read
   files directly. Start from the project root, then go deeper into each major directory.

3. **For each module/directory you explore:**
   - Identify key exports, classes, and functions
   - Note dependencies on other modules
   - Look for recurring patterns
   - Spot gotchas, edge cases, and non-obvious constraints
   - Check for undocumented configuration or environment requirements

4. **Persist findings immediately** — for each discovery:
   - Use `knowledge_append` with `target: "gotchas"` for edge cases and constraints
   - Use `knowledge_append` with `target: "patterns"` for recurring patterns
   - Use `knowledge_append` with `module: "<name>"` for module-specific findings

5. **Update AI.md** — use `knowledge_populate_ai_md` to fill in:
   - Project Overview
   - Architecture (directory → purpose mapping)
   - Tech Stack (with versions)
   - Key Commands (build, test, dev)
   - Important Constraints
   - Common Pitfalls

6. **Update INDEX.md** — edit `.ai/knowledge/INDEX.md` to add a row for
   each module you analyzed with its path, key exports, and file count.

## What NOT to persist
- Trivially obvious information readable from the code
- Task-specific context that won't help future sessions
- Information already in the knowledge base
