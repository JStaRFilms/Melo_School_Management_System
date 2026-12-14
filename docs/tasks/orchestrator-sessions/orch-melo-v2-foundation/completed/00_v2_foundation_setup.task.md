# Task 00 — Melo V2 Foundation Setup (Option A)

**Status:** Completed (`v2-foundation-v0`)
**Base:** `origin/master` (`6a0cc734`)

## Completed Deliverables
- Created clean `v2/foundation` worktree & `v2` integration branch (`v2-foundation-v0`).
- Ran Architecture Council review (Claude Opus 5.5 + Gemini 4 Neon; GPT-6.2 Sol noted unavailable due to quota) and synthesized all 6 repo-grounded upgrades into `docs/v2/`.
- Archived design reference explorations in `docs/v2/design-explorations/`.
- Authored `docs/v2/{README,ARCHITECTURE,ADMIN_IA_CONTRACT,ROADMAP,TEAM_ONBOARDING,DEVIATIONS,COUNCIL_SYNTHESIS}.md`.
- Initialized Takomi orchestration session `orch-melo-v2-foundation`.
- Permanently bundled core skills into `.agents/skills/` and created `.agents/skills/melo-v2-guard/SKILL.md`.
- Upgraded `AGENTS.md` and `CLAUDE.md` with V2 contracts and Autonomous Pushback + Deviation Log rules.
- Scaffolded `@school/ui` (`packages/ui`) with Forest & Cream + light/dark semantic tokens, Tailwind preset, 6 core primitives, and wired `transpilePackages` + Tailwind `content` + `darkMode: "class"` across apps.
- Extended `@school/shared/theme` additively with Forest & Cream constants and light/dark mode support.
