---
description: Stage all changes and commit locally with a conventional commit message (no push)
---

# /git-stage-commit — Stage & Commit (No Push)

Stage all unstaged and modified changes and commit them locally. Do NOT push.

## Instructions

1. **Check the knowledge base** — If `.ai/knowledge/` exists but `gotchas.md` and `patterns.md` are empty (no `### ` entries), note that `/learn` can populate it.
2. **Stage all changes** — Run `git add -A`.
3. **Review staged changes** — Run `git diff --cached --stat`.
4. **Generate a conventional commit message** (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`, `test:`; first line ≤ 72 chars; optional body explaining WHY).
5. **Commit locally** — Run `git commit -m "<message>"`. Do NOT push.
6. **Report** — Show commit hash, message, and file count.
