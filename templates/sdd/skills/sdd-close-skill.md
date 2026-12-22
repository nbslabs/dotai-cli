# Skill: SDD Phase 5 — Close

## Purpose
Synchronize `.ai/knowledge/` with everything built and decided, record architecture decisions (ADRs), and close out the feature.

## Instructions
1. Read `.ai/sdd/<feature>/state.json`. **Gate check**:
   - For `standard` / `strict` tracks, require `approvals.review.approved === true`.
   - For `quick` track, require all tasks `done` with `verdict: pass`.
2. Read `spec.md`, `design.md` (if present), `tasks/*.md`, and `code-review.md` (if present).
3. Update `.ai/knowledge/` (via `knowledge_append` MCP tool or direct edits):
   - New modules, interfaces, and patterns established
   - Non-obvious gotchas or constraints discovered during Build/Review
   - For significant architectural choices, create an ADR in `.ai/knowledge/decisions/<YYYY-MM-DD>-<feature>.md`
4. Update `state.json` (`phase: "closed"`) and write `.ai/sdd/<feature>/.synced` with the ISO timestamp.
5. Tell the developer the feature is closed and can be archived with `dotai sdd archive <feature>`.
