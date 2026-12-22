# Skill: SDD Phase 3 — Build

## Purpose
Execute tasks sequentially (or parallel-marked tasks via sub-agents) with an automated **implement → test → verify → commit** loop.

## Instructions
1. Read `.ai/sdd/<feature>/state.json`. **Gate check**:
   - For `standard` / `strict` tracks, require `approvals.plan.approved === true`.
   - For `quick` track, require `approvals.spec.approved === true`.
   - If unapproved, stop and tell the developer the exact `dotai sdd approve` command.
2. Read `AI.md`, always-apply `.ai/rules/`, `.ai/knowledge/`, and `design.md` (if present).
3. Select the lowest-indexed task in `tasks/` whose `status` is `pending` or `failed` and whose `depends_on` tasks are all `done` (`verdict: pass`). (If `parallel: true` and multiple independent tasks are ready, sub-agent tools may run them concurrently.)
4. For the task:
   a. Follow its Implementation Steps and Files list.
   b. **Test-first verification**: Write and run the automated tests specified in the task's **Tests** section (plus existing tests).
   c. Verify every Acceptance Criterion using real test output and code inspection.
   d. **Bounded retries**: If verification fails, retry up to **3 attempts** focusing only on failing criteria. If still failing after 3 attempts, set `status: failed`, `verdict: fail`, explain the root cause clearly, and stop for human help.
   e. On PASS: commit the task cleanly (`feat(<feature>): T01 <short summary>`), record `status: done`, `verdict: pass`, and `commit: <short-sha>` in both the task file frontmatter and `state.json`.
5. **Mode**:
   - In `strict` track or when invoked with `--step`: pause after each completed task and report progress.
   - Otherwise (`--all` or default): continue until all tasks pass, then advance `state.json` `phase` to `"review"` (or `"close"` for `quick` track).
