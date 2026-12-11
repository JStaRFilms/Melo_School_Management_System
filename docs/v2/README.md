# Melo Schools V2 — Operating Manual & Architecture Index

> **Product promise:** *"When I step away, my team still knows what happened and what to do next."*

This directory is the canonical blueprint for **Melo V2** on branch `v2` (bootstrapped from `v2/foundation` at `origin/master` `6a0cc734`, tagged `v2-foundation-v0`). Every human developer, designer, and AI coding agent working on V2 starts here.

## Document Map

| Document | Purpose | Audience |
| --- | --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System topology, immutable financial ledger, `/gate` & `/ops` RBAC isolation, `#151` Agent Control seam, schema safety, brand & favicon hardening | Backend, Full-Stack, Agents |
| [ADMIN_IA_CONTRACT.md](ADMIN_IA_CONTRACT.md) | The 4 converged Admin IA invariants, 5 stable RBAC domains, unified route registry, Class/Student 360°, mobile rules, and design freedom boundaries | UI/UX, Frontend, Agents |
| [ROADMAP.md](ROADMAP.md) | Phase 1 (2-week pilot), Phase 2, Phase 3 (~1-month full trajectory), and flexible open GitHub issues triage | Everyone |
| [TEAM_ONBOARDING.md](TEAM_ONBOARDING.md) | Git Flow A branching, personal Convex setup, Infisical `setup:dev`, role ownership, Thursday/Friday reporting | Team & New Contributors |
| [DEVIATIONS.md](DEVIATIONS.md) | Autonomous Pushback protocol + structured log of any deliberate human overrides of V2 rules for later audit | Agents & Reviewers |
| [COUNCIL_SYNTHESIS.md](COUNCIL_SYNTHESIS.md) | Multi-model Architecture Council scorecard, concrete repo findings, and resolutions baked into V2 Foundation | Technical Lead & Architects |
| [design-explorations/README.md](design-explorations/README.md) | Interactive HTML prototypes & PDF reference pack from 3 independent design explorations for Johanan, Michael, and Justina to remix | UI/UX & Frontend |

## Takomi Orchestration Session

Ready-to-claim parallel work slices (with built-in `Agent Setup` blocks pointing to `.agents/skills/`) live in:
- [`docs/tasks/orchestrator-sessions/orch-melo-v2-foundation/master_plan.md`](../tasks/orchestrator-sessions/orch-melo-v2-foundation/master_plan.md)

## Quick Rules for Every Agent Touching V2

1. Read root [`AGENTS.md`](../../AGENTS.md) and [`packages/convex/_generated/ai/guidelines.md`](../../packages/convex/_generated/ai/guidelines.md) before writing code.
2. Put reusable V2 UI primitives in `@school/ui` (`packages/ui`) — never duplicate buttons, cards, status pills, tables, drawers, or shells across apps.
3. Cross-check references across all 7 apps (`admin`, `portal`, `teacher`, `apply`, `sites`, `platform`, `www`) before changing shared types, theme tokens, or routes.
4. Expose clean server-side `preview*` helpers and idempotent, structured-argument mutations so Phase 3 Agent Control (`#151`) slides in without rewriting domain logic.
5. Push back if asked to violate V2 architecture, privacy, or UI rules; if overridden by a human, log it in [DEVIATIONS.md](DEVIATIONS.md).
6. Run the `.agents/skills/melo-v2-guard/SKILL.md` compliance audit before opening any PR into `v2`.
