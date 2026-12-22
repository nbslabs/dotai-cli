# Skill: SDD Phase 1 — Specify

## Purpose
Transform `idea.md` into a clear, testable `spec.md` with numbered requirement IDs (`REQ-001`, `REQ-002`, ...) and Given/When/Then acceptance criteria.

## Instructions
1. Read `AI.md`, always-apply rules in `.ai/rules/`, `.ai/sdd/<feature>/state.json`, and `.ai/sdd/<feature>/idea.md`.
2. **Clarify first**: If any requirement, edge case, or boundary is ambiguous, ask the developer **up to 5 focused clarifying questions** and wait for answers before writing `spec.md`.
3. Write `.ai/sdd/<feature>/spec.md` containing:
   - **Overview** — concise goal statement.
   - **Requirements** — numbered IDs (`REQ-001`, `REQ-002`, ...), each specific and testable.
   - **Acceptance Criteria** — Given / When / Then scenarios mapped to each `REQ-###`.
   - **Edge Cases & Error States** — explicit failure behavior.
   - **Non-Functional Requirements** — security, performance, compatibility constraints.
   - **Out of Scope** — explicit exclusions.
4. **Track `quick`**: If `state.json` has `"track": "quick"`, also generate concise single-file tasks directly in `.ai/sdd/<feature>/tasks/` (each with YAML frontmatter `id`, `covers`, `depends_on`, Acceptance Criteria, and Tests) so Phase 2 can be skipped.
5. Update `state.json` (`phase: "specify"`, `updatedAt`).
6. **Human Gate**: Stop and tell the developer to review `spec.md` and run `dotai sdd approve <feature> spec`.
