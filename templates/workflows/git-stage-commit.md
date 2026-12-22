---
description: Stage all changes and commit locally with a conventional commit message (no push)
---

# /git-stage-commit — Stage & Commit (No Push)

1. Run `git add -A`.
2. Run `git diff --cached --stat` to review staged changes.
3. Generate a conventional commit message (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`, `test:`, first line ≤ 72 chars).
4. Run `git commit -m "<message>"`. Do NOT push.
5. Report the commit hash, message, and file count.
