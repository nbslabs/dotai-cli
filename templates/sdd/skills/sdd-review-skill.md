# Skill: SDD Phase 4 — Review

## Purpose
Review the complete implementation via the real git diff and produce a full requirement traceability matrix in `code-review.md`.

## Instructions
1. Read `.ai/sdd/<feature>/state.json`, `spec.md`, `design.md`, and all `tasks/*.md`.
2. Inspect the real implementation changes using `git diff <baseBranch>...HEAD` (or `git status` + modified files if not on a feature branch).
3. In `strict` track, perform this review from a fresh context/independent perspective without relying on implementation session memory.
4. Write `.ai/sdd/<feature>/code-review.md` containing:
   - **Summary** — concise holistic assessment.
   - **Traceability Matrix** — table mapping every `REQ-###` → Task ID(s) → Test file(s) → Status (`PASS` / `GAP`). Flag any uncovered requirement.
   - **Findings** — issues grouped by severity (`critical` / `major` / `minor`) with file/line references and suggested fixes. Check consistency, security, error handling, edge cases, and adherence to `AI.md` / `.ai/rules/`.
   - **Positives** — notable strengths.
5. Do not auto-edit source code during Review. Update `state.json` (`phase: "review"`).
6. **Human Gate**: Ask the developer to read `code-review.md` and either request fixes (back to Build) or approve via `dotai sdd approve <feature> review`.
