# Skill: SDD Phase 2 — Plan

## Purpose
Produce a global technical design (`design.md`) and single-file, test-ready task specifications (`tasks/01_<slug>.md`) that cover every `REQ-###`.

## Instructions
1. Read `.ai/sdd/<feature>/state.json`. **Gate check**: if `approvals.spec.approved` is not `true`, stop and ask the developer to run `dotai sdd approve <feature> spec`.
2. **Brownfield awareness**: Read `AI.md`, always-apply `.ai/rules/`, `.ai/knowledge/`, and the existing source files affected by `spec.md`.
3. Write `.ai/sdd/<feature>/design.md`:
   - High-level architecture, data models, APIs/interfaces, module boundaries
   - **Existing patterns reused** (citing real files in this codebase)
   - Key risks and trade-offs
4. Decompose into single-file tasks at `.ai/sdd/<feature>/tasks/<NN>_<slug>.md`, each with YAML frontmatter:
   ```yaml
   ---
   id: T01
   covers: [REQ-001, REQ-002]
   depends_on: []
   parallel: false
   status: pending
   ---
   ```
   And sections: **Goal**, **Implementation Steps**, **Files to Create/Modify**, **Acceptance Criteria**, and **Tests** (exact automated tests to write and run).
5. Ensure every `REQ-###` in `spec.md` is covered by at least one task and there are no dependency cycles (the developer can verify via `dotai sdd validate <feature>`).
6. Update `state.json` (`phase: "plan"`, populate `tasks` map with `status: "pending"`).
7. **Human Gate**: Stop and ask the developer to review `design.md` and `tasks/` and run `dotai sdd approve <feature> plan`.
