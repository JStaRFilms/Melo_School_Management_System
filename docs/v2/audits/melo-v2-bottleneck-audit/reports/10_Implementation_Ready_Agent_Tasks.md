# Implementation-Ready Tasks for Future AI Agents (14 Scoped Task Packets)

Every task below is **copy-paste-ready**, self-contained, scoped to non-overlapping file paths, explicitly tagged with its **Model Routing Tier**, **Safeguard Preserved**, and **Verifiable Acceptance Criteria** so future agents can execute the Melo V2.5 transformation in parallel with minimal human supervision.

---

### `TASK-01`: Provision Swap, zram & `flock` Build Semaphore (Day 1 | Tier 1 `gpt-6.2-sol` + Host Sudo)
- **Solves:** `BN-01` (24 host OOM kills / 6.74h failed runtime)
- **Owned Paths:** `scripts/with-build-slot.sh`, `package.json` (root scripts wrapper)
- **Spec:** Add a 16 GiB `/swapfile` (`vm.swappiness=20`), optional zram, and a lightweight 25-line `scripts/with-build-slot.sh` that acquires 1 of `N` `flock` slots (`/tmp/melo-heavy-slot-{1..N}.lock`, default `N=2` on `<16 GiB` RAM, `N=4` on `>=32 GiB` RAM) with standard `NODE_OPTIONS="--max-old-space-size=2048"` (or `4096` on 32+ GiB). Wrap heavy `typecheck`/`build`/`test` invocations.
- **Safeguard Preserved:** Zero weakening of build/test assertions; only bounds simultaneous Node heap contention.
- **Acceptance Criteria:** `free -h` confirms `>=16 GiB` swap; running 4 simultaneous `scripts/with-build-slot.sh` commands queues at `N` concurrent slots with exit code `0` and zero OOMs.

### `TASK-02`: Refactor `AGENTS.md`, `CLAUDE.md`, `PreviewWorkflow.md` & `TEAM_ONBOARDING.md` (Day 1 | Tier 0 `flash`/`mini` + Tier 1 Review)
- **Solves:** `BN-06`, `BN-09`, `BN-16`, `BN-17` (495M pre-read tokens, 20.66h avoidable `user_input` wait, 118 `[skip vercel]` commits)
- **Branch:** `chore/v2-lean-governance-rules` off `origin/v2`
- **Owned Paths:** `AGENTS.md`, `CLAUDE.md`, `docs/testing/PreviewWorkflow.md`, `docs/v2/TEAM_ONBOARDING.md`, `docs/TEAM.md`
- **Spec:** Apply the exact before/after diffs in [11_Proposed_Rule_and_Instruction_Revisions.md](../reports/11_Proposed_Rule_and_Instruction_Revisions.md): shrink `AGENTS.md` to `<=120` lines with Always-On Invariants + Task-to-Doc Routing Table + 3-Tier Authority Matrix (explicitly pre-authorizing Tier-A synthetic QA `content-poodle` & worktree spawning; banning non-P0 `user_input` during 23:00–08:00 WAT; removing hardcoded Design Thread URI). Replace `CLAUDE.md` with `@AGENTS.md`. Update `PreviewWorkflow.md:30` to reference `vercel.json` (`git.deploymentEnabled: false`) + `deploy-vercel.yml` + 4-branch model. Move 9-person human org notes from `TEAM_ONBOARDING.md` to optional `docs/TEAM.md`.
- **Safeguard Preserved:** All Convex schema, immutable kobo ledger, `/gate` privacy, `@school/observability`, and Tier-C Prod/Preview deploy guards remain Always-On Invariants.
- **Acceptance Criteria:** `wc -l AGENTS.md` <= 120; `rg "skip vercel" docs/testing/PreviewWorkflow.md` returns 0 active instructions; `rg "t3-thread://" AGENTS.md` returns 0 matches.

### `TASK-03`: Decouple `typecheck` from `build` Using `next typegen` + Restore Turbo Cache (Day 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-05` (91.5s med / 23.0m max double-typecheck trap)
- **Branch:** `perf/v2-turbo-typegen-and-cache` off `origin/v2`
- **Owned Paths:** `turbo.json`, `package.json`, `apps/*/package.json`, `packages/*/tsconfig.json`
- **Spec:** Add `"typegen": "next typegen"` to all 7 `apps/*/package.json`; change `"typecheck": "next typegen && tsc --noEmit"`; remove `rmSync('.next')` from default `"build"` (add separate `"clean"` script). In `turbo.json`: add cacheable `"typegen"` (`outputs: [".next/types/**"]`), change `"typecheck"` `dependsOn` from `["build", "^build"]` to `["typegen", "^typecheck"]` (`outputs: [".cache/tsconfig.tsbuildinfo"]`), audit `env`/`globalEnv` and remove `"cache": false` on `build`. Enable `"incremental": true` + `"tsBuildInfoFile": ".cache/tsconfig.tsbuildinfo"` across workspaces (including `packages/observability`).
- **Safeguard Preserved:** `.next/types` route types are still generated before `tsc --noEmit`; full `next build` remains intact for CI/Vercel.
- **Acceptance Criteria:** Cold `pnpm --filter @school/admin typecheck` completes in `<25s`; warm cached second run completes in `<3s` with Turbo `FULL TURBO`; `pnpm --filter @school/admin build` succeeds cleanly.

### `TASK-04`: Risk-Tiered `melo-v2-guard`, Hard R2 `sol-loop` Cap & `.agents/skills/` Deduplication (Day 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-06`, `BN-14` (203/244 drifted duplicate skill files, R3–R5 review churn, stale guard line refs)
- **Branch:** `chore/v2-skills-dedupe-and-guard-tiers` off `origin/v2`
- **Owned Paths:** `.agents/skills/**`, `scripts/setup-dev.mjs`
- **Spec:** Delete the 10 globally duplicated skill folders from `.agents/skills/` (retaining ONLY `melo-v2-guard` and `verify-melo`). Add `.agents/skills/required-global-skills.json` verified by `scripts/setup-dev.mjs`. Update `.agents/skills/melo-v2-guard/SKILL.md` to Lite (`<=150 LOC` non-sensitive) vs Full (domain-scoped), remove stale `file:line` numbers, add `pilot` + `@school/observability`. Document hard R2 cap for `sol-loop` (unresolved R2 -> 10-line escalation packet).
- **Safeguard Preserved:** Global Takomi skills stay single-source-of-truth (checked at setup); Full guard still audits every schema/billing/RBAC/UI-shell PR.
- **Acceptance Criteria:** `ls .agents/skills/` lists only `melo-v2-guard`, `verify-melo`, and `required-global-skills.json`; `pnpm test:infisical` passes.

### `TASK-05`: Zero-Conflict PR Deviation Template & Living Project Registries (Day 1 | Tier 0 `flash`/`mini`)
- **Solves:** `BN-03`, `BN-08`, `BN-11`, `BN-12` (`DEVIATIONS.md` #5 conflict hotspot, 92 repeated default msgs, compaction amnesia)
- **Branch:** `chore/v2-pr-deviation-and-registries` off `origin/v2`
- **Owned Paths:** `.github/PULL_REQUEST_TEMPLATE.md`, `docs/v2/OPERATIONS_DEFAULTS.md`, `docs/v2/BUSINESS_RULES.md`, `docs/v2/WORKSTREAM_STATE.md`, `docs/v2/DECISION_DIGEST.md`
- **Spec:** Add `.github/PULL_REQUEST_TEMPLATE.md` with structured `## Guard Tier`, `## Pre-Build Discovery Link`, and `## Deviation (if any)` blocks. Seed `OPERATIONS_DEFAULTS.md` (1-page Branch->Convex->Vercel matrix, `[build vercel]` / `deploy-vercel.yml`, Sol-loop triggers), `BUSINESS_RULES.md` (dated domain invariants for Mode B proportional split, oldest-first arrears, sponsor pools, dual-control >₦20k waivers, guardian billing opt-out), `WORKSTREAM_STATE.md` (5 standing lanes), and `DECISION_DIGEST.md` template.
- **Safeguard Preserved:** Every override remains auditable via PR body + `deviation-approved` GitHub label while eliminating 16 `<=4h` merge conflicts on `DEVIATIONS.md`.
- **Acceptance Criteria:** All 5 files exist, stay concise (`<=150` lines each), and pass markdown lint.

### `TASK-06`: Automated Worktree & Branch Garbage Collector (Day 1 / Week 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-15` (86 unreaped worktrees, 372 local branches, 72% disk full)
- **Branch:** `chore/v2-worktree-gc` off `origin/v2`
- **Owned Paths:** `scripts/worktree-gc.mjs`, `scripts/worktree-gc.test.mjs`, `package.json` (`"ops:worktree-gc"`)
- **Spec:** Write a safe, `--dry-run`-default Node script that lists all worktrees, identifies merged or detached-HEAD worktrees idle `>48h` with zero uncommitted changes and zero active process/lockfile in `/tmp/melo-agent-qa-*`, deletes `.next` older than `24h`, prunes eligible worktrees (`git worktree remove` + `git worktree prune`), prunes `[gone]` local branches, and warns on any `<repo>/tmp/` worktree. Add unit tests.
- **Safeguard Preserved:** Refuses to touch any worktree with dirty `git status`, unpushed commits, or active lockfile; `--apply` required for deletion.
- **Acceptance Criteria:** `node scripts/worktree-gc.mjs --dry-run` accurately flags stale worktrees without deleting anything; `node --test scripts/worktree-gc.test.mjs` passes.

### `TASK-07`: Add GitHub Actions PR CI (`.github/workflows/ci-pr.yml`) & `check-v2-guard.mjs` (Week 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-10` (0 CI workflows, 57.7% stranded Kilo comments, 7 escaped P1s `#353`)
- **Branch:** `ci/v2-pr-checks-and-guard-script` off `origin/v2`
- **Owned Paths:** `.github/workflows/ci-pr.yml`, `scripts/check-v2-guard.mjs`, `scripts/check-v2-guard.test.mjs`
- **Spec:** Implement deterministic `scripts/check-v2-guard.mjs` checking `git diff origin/v2...HEAD` for: (1) non-optional fields added to populated Convex tables, (2) direct `posthog-*` imports outside `packages/observability`, (3) `.env*` / secret filenames, (4) direct `@school/ui` imports from `packages/convex`. Wire `.github/workflows/ci-pr.yml` on `pull_request` to `v2/pilot/preview/master` running `check-v2-guard.mjs`, `audit-theme-colors.mjs`, and Turbo `--filter=...[origin/v2]` `typecheck`, `lint`, and fast unit tests. Document branch-protection & Kilo `sol-reviewed` skip rule in PR body.
- **Safeguard Preserved:** Automates deterministic guardrails on GitHub runners (zero VPS RAM load) and ensures Kilo completes before merge.
- **Acceptance Criteria:** Workflow syntax valid; `node scripts/check-v2-guard.mjs` passes on clean `origin/v2` and fails on synthetic violation test fixtures.

### `TASK-08`: Pre-Build Discovery Tooling — Clickable HTML Prototype & Pre-John UI Gate (Week 1 | Tier 1 `gpt-6.2-sol` / Tier 0)
- **Solves:** `BN-04`, `BN-11` (47 UI rejections, 21 UX polish PRs, 74 unmigrated dark-mode files)
- **Branch:** `chore/v2-prebuild-discovery-gates` off `origin/v2`
- **Owned Paths:** `docs/v2/templates/SCENARIO_MATRIX_TEMPLATE.md`, `scripts/pre-review-ui.mjs`, `docs/v2/prototypes/README.md`
- **Spec:** Create the 10-Row Nigerian School Finance/RBAC/Academics Scenario Matrix template and a lightweight `scripts/pre-review-ui.mjs` script that runs `audit-theme-colors.mjs`, captures 1440px desktop + 390px mobile Light & Dark Playwright screenshots of a prototype HTML or target URL, and outputs a concise pass/fail pre-John checklist.
- **Safeguard Preserved:** Catches dark-mode, overflow, scrollbar, and high-density Lagos data defects before John spends a minute reviewing.
- **Acceptance Criteria:** Running `node scripts/pre-review-ui.mjs --html <sample.html>` produces 4 PNGs (1440/390 × light/dark) and exits non-zero on unapproved hardcoded light colors.

### `TASK-09`: Parallelize Convex Vitest (`pool: 'forks'`) & Split Monolithic Integration Tests (Week 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-13` (`fileParallelism: false` serializing 146 Convex tests up to 506s SIGTERM)
- **Branch:** `perf/v2-parallel-vitest` off `origin/v2`
- **Owned Paths:** `packages/convex/vitest.config.ts`, `packages/convex/package.json`, `packages/convex/functions/billingLedger.integration.test.ts` (split into `billingLedger.*.integration.test.ts`)
- **Spec:** Replace global `fileParallelism: false` with a dual-project Vitest config: pure unit tests (`fileParallelism: true`, `pool: 'threads'`) and `convex-test` integration suites (`pool: 'forks'`, `maxWorkers: process.env.VITEST_MAX_WORKERS || 2`). Split the 3,145-LOC `billingLedger.integration.test.ts` into 4–5 focused domain test files (`invoices`, `payments`, `sponsors`, `waivers`, `reversals`) with zero dropped assertions.
- **Safeguard Preserved:** 100% of existing ledger invariant assertions preserved; process-level fork isolation prevents shared-state flakiness.
- **Acceptance Criteria:** Full `pnpm --filter @school/convex test` passes 100% with `>=50%` wall-clock speedup and zero flaky reruns (verify 2 consecutive runs).

### `TASK-10`: Parallelize Vercel Deploy Matrix & Add Nightly `REPO_MAP.md` Generator (Week 1 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-16`, `BN-17` (120m serial deploy timeout, 17.8m blocking watch, 6,947 shell read/search calls)
- **Branch:** `ops/v2-parallel-vercel-and-repomap` off `origin/v2`
- **Owned Paths:** `.github/workflows/deploy-vercel.yml`, `scripts/deploy-vercel.mjs`, `scripts/generate-repo-map.mjs`
- **Spec:** Refactor `deploy-vercel.yml` into `plan` (`--plan-json` outputting affected app list) + parallel `deploy` matrix job (`fail-fast: false`, `--app ${{ matrix.app }}`); add `--no-wait` option to `scripts/deploy-vercel.mjs`. Add `scripts/generate-repo-map.mjs` producing a `<3K`-token `docs/v2/REPO_MAP.md` (apps, routes, `@school/ui` exports, Convex tables & top functions).
- **Safeguard Preserved:** Preserves `workflow_dispatch` manual trigger, exact target validation, and `dry_run` mode.
- **Acceptance Criteria:** `node scripts/deploy-vercel.mjs --target pilot --app changed --dry-run --plan-json` outputs valid JSON matrix; `node scripts/generate-repo-map.mjs` runs in `<3s` and produces `<3,500` est. tokens.

### `TASK-11`: Modularize `schema.ts` & Auto-Generate `schemaCoverageRegistry` / `tenantPurgeManifest` / `seed` Lists (Weeks 2–3 | Tier 1 `gpt-6.2-sol` + Tier 3 Review)
- **Solves:** `BN-07` (`#1, #3, #7, #8` repo merge-conflict hotspots)
- **Branch:** `refactor/v2-modular-schema-and-manifests` off `origin/v2`
- **Owned Paths:** `packages/convex/schema.ts`, `packages/convex/schema/**`, `packages/convex/schemaCoverage.ts`, `packages/convex/functions/academic/tenantPurgeManifest.ts`, `packages/convex/functions/academic/seed.ts`, `scripts/sync-convex-manifests.mjs`
- **Spec:** Extract the remaining 204 inline tables from `packages/convex/schema.ts` into domain modules under `packages/convex/schema/`, reducing `schema.ts` to `<100` lines. Add `scripts/sync-convex-manifests.mjs` generating per-domain coverage JSON files and deriving `TENANT_SCHOOL_TABLES` & `DEMO_SCHOOL_TABLES` automatically from schema metadata. Verify identical Convex schema validator fingerprints before & after (`0` behavioral or schema diff!).
- **Safeguard Preserved:** Exact validator fingerprint parity checked by `schemaCoverage.test.ts`; widen-only schema compatibility preserved 100%.
- **Acceptance Criteria:** `schema.ts` < 120 lines; `schemaCoverage.test.ts` + full `@school/convex` test suite pass 100% with zero table/index diff.

### `TASK-12`: Decompose Top-4 Backend God-Files (`billing.ts`, `studentEnrollment.ts`, `splitBilling.ts`, `academicSetup.ts`) (Weeks 2–4 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-07` (`345` reads of 4,259-LOC `billing.ts`, 15 `<=4h` collisions)
- **Branch:** `refactor/v2-split-convex-god-files` (1 PR per file to keep diffs clean!)
- **Owned Paths:** `packages/convex/functions/billing.ts` -> `packages/convex/functions/billing/**` (and sibling domains)
- **Spec:** Extract internal helper logic and cohesive domain handlers into `<500`-LOC modules while keeping public Convex API export names intact (re-exporting from original entrypoints so zero frontend callers break). Execute as 4 independent sequential PRs.
- **Safeguard Preserved:** Zero breaking changes to `api.*` paths; `postLedgerEntry` single-writer invariant strictly preserved.
- **Acceptance Criteria:** All extracted modules `<600` LOC; `pnpm --filter @school/convex typecheck && test` pass 100%; `git diff packages/convex/_generated/api.d.ts` shows zero removed public API functions.

### `TASK-13`: Ephemeral-Port 7-App QA Runner & Remaining Dark-Mode Sweep (Weeks 3–4 | Tier 1 `gpt-6.2-sol` + Tier 0)
- **Solves:** `BN-12` (fixed ports 3101–3103 lockouts, 3/7 apps, `next-env.d.ts` dirtying, 62 unmigrated dark-mode files)
- **Branch:** `feat/v2-ephemeral-qa-runner` off `origin/v2`
- **Owned Paths:** `scripts/qa/core.mjs`, `scripts/qa/supervisor.mjs`, `scripts/qa/cli.mjs`, `.agents/skills/verify-melo/SKILL.md`
- **Spec:** Replace fixed ports `3101/3102/3103` with dynamic ephemeral port blocks (`3200 + slot*10`) per QA session; keep exclusive backend lockfile ONLY for `--allow-synthetic-writes`; add `platform`, `apply`, `sites`, `www` attestation configs; stop mutating tracked `next-env.d.ts` during QA runs. Follow with a Tier-0 + Tier-1 dark-mode migration PR covering the 62 unmigrated Admin/Teacher files.
- **Safeguard Preserved:** Exact-target attestation (`content-poodle-172` only; strict denial of normal-dev/Preview/Prod) remains untouched.
- **Acceptance Criteria:** Two concurrent read-only `qa:roles` sessions run simultaneously on different slots with zero lease conflicts; `git status` stays clean after `qa:stop`.

### `TASK-14`: Persist Session-UUID Telemetry, PR Cost Comment & Runaway Circuit Breakers (Weeks 4–6 | Tier 1 `gpt-6.2-sol`)
- **Solves:** `BN-18` (`0/245` unlinked `takomi` sessions, `2.93 GiB` SQLite growth, zero runaway alerts)
- **Branch:** `ops/v2-cost-telemetry-and-breakers` off `origin/v2`
- **Owned Paths:** `scripts/pr-cost-summary.mjs`, `scripts/audit-runaway-sessions.mjs`, `docs/v2/COST_MONITORING.md`
- **Spec:** Build a read-only telemetry summary script joining `orchestration_v2_projection_provider_threads.payload_json` session UUIDs to `token_by_session` so per-PR token/cost/cache-hit metrics are posted automatically on PRs, and add a watchdog alerting on any active session exceeding `30M` tokens, `20m` runtime, `<88%` cache hit, or `>25` consecutive zero-edit reads. Document monthly `statev2.sqlite` archive/VACUUM SOP.
- **Safeguard Preserved:** Strictly read-only against active `statev2.sqlite` (`?mode=ro`); never logs prompts, secrets, or PII.
- **Acceptance Criteria:** Script links `>=95%` of V2 sessions to threads/models and prints clean per-PR Markdown summary.
