# SDD Toolkit (v2 — 5-Phase Workflow)

Spec-Driven Development (SDD) turns a feature idea into verified, spec-traced code in **5 phases**, **3 human approval gates**, and **1 `/sdd` command**.

## Workflow Overview

| Phase | Name | Output | Gate |
|-------|------|--------|------|
| 1 | **Specify** | `spec.md` (with `REQ-001` IDs + Given/When/Then criteria) | `dotai sdd approve <feature> spec` |
| 2 | **Plan** | `design.md` + single-file `tasks/01_<slug>.md` (steps, criteria, tests) | `dotai sdd approve <feature> plan` |
| 3 | **Build** | Code + automated tests + per-task commits (verdict in task frontmatter) | — (per-task in `strict` track) |
| 4 | **Review** | `code-review.md` (`git diff` + REQ → task → test traceability matrix) | `dotai sdd approve <feature> review` |
| 5 | **Close** | Updates `.ai/knowledge/`, records ADRs, archives to `_archive/` | Automatic |

## Scale-Adaptive Tracks

| Track | When to use | Phases | Gates |
|-------|-------------|--------|-------|
| `quick` | Bugfixes & small changes (≤ 3 tasks) | Specify-lite → Build → Close | 1 (`spec`) |
| `standard` | Typical features (default) | All 5 | 3 (`spec`, `plan`, `review`) |
| `strict` | Security-critical or regulated work | All 5 + independent verification | 3 + per task |

## Commands

```bash
dotai sdd new <name> [--track quick|standard|strict] [--branch]
dotai sdd next [name]                  # Shows the exact next step
dotai sdd approve <name> [spec|plan|review]
dotai sdd validate [name]              # Checks REQ coverage, criteria, tests, dependency cycles
dotai sdd status [name] [--json]
dotai sdd archive <name>               # Moves completed feature to _archive/
dotai sdd migrate [name]               # Converts legacy 8-phase features to v2
```

Inside your AI coding tool, use the single router command:

```
/sdd                     # List features & suggest next step
/sdd <feature>           # Run the next phase from state.json
/sdd <feature> build     # Run an explicit phase
/sdd <feature> amend "…" # Update spec & re-plan affected tasks only
```

## Rules for AI Agents

1. Always read `AI.md` and `alwaysApply: true` rules in `.ai/rules/` first — never contradict project principles.
2. Always check `.ai/sdd/<feature>/state.json` before starting a phase. Never advance past an unapproved human gate.
3. Prefer automated tests over prose verification whenever the project has a test runner.
4. Keep retries bounded (max 3 attempts per task) and stop with a concise diagnosis if blocked.
