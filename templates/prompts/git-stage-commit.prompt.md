---
mode: agent
description: Stage all changes and commit locally with a relevant message (no push)
---

Stage all unstaged and modified changes and commit them locally. Do NOT push.

1. Run: `git add -A`
2. Run: `git diff --cached --stat` to review what is staged.
3. Generate a conventional commit message based on the diff (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`, `test:`, first line max 72 chars).
4. Run: `git commit -m "<generated message>"`
5. Do NOT push. Report the commit hash, message, and file count.
