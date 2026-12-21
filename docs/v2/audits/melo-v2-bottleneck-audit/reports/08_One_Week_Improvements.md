# Improvements Achievable in One Week (Days 2–7)

Together with the Day-1 fixes, completing these **8 Week-1 upgrades** unlocks **87.3% of total measured friction**, **87.1% of founder time savings (`16.15h/sprint`)**, **81.6% of agent compute savings (`41.46h/sprint`)**, and **87.4% of API-equivalent savings (`$683.99/sprint`)**.

---

### Week-1 Upgrade 1: Migrate Dev VPS to 32–64 GiB RAM / 8–16 vCPUs + Provider Auto-Failover (`BN-01`, `BN-08`)
- **Effort:** 4–6 hours | **Cash Cost:** ~$25–$45/mo (paid back >20x by ending OOM kills & consolidating overflow seats)
- **Why:** Current host (`11.68 GiB RAM`, `3.74 GiB` available, `6 vCPU`) physically caps safe parallel builds at 1–2 despite Takomi supporting 8 concurrent agents; `58` quota kills + `24` OOM kills wasted `10.61h` and triggered `37` cache-destroying manual handoffs.
- **Implementation:**
  1. Provision 32–64 GiB RAM / 8–16 vCPU NVMe host (e.g., Hetzner CCX33/AX42 or Contabo VPS 40/50) with 16 GiB swap + `NODE_OPTIONS="--max-old-space-size=4096"`.
  2. Raise `flock` heavy-build slots from `2` -> `4–5`.
  3. Configure automatic provider failover chain (`takomi -> codex_2 -> antigravity_2`) on `RESOURCE_EXHAUSTED` / `429` / `ECONNRESET` and an auto-resume watchdog (strict 2-retry cap, emitting a 10-line Structured Escalation Packet on retry 3).
- **Measurable Outcome:** `0` OOM kills; sustained concurrency lifts from `1.51x` -> `3.0x–4.5x`; eliminates ~80% of `"continue"` and quota-switch human messages.

### Week-1 Upgrade 2: Deploy GitHub Actions PR CI (`.github/workflows/ci-pr.yml`) + Kilo Merge Gate (`BN-10`, `BN-12`)
- **Effort:** 4–6 hours
- **Why:** Zero CI workflows exist today (`deploy-vercel.yml` is manual-only). 50.9% of V2 PRs merged in `<=5 min`, stranding **131/227 (57.7%) Kilo inline comments** and leaking **7 P1 bugs (`#353`)**, while local verification consumed 34.47h of VPS RAM/CPU.
- **Implementation:**
  1. Create `.github/workflows/ci-pr.yml` running on `pull_request` to `v2`, `pilot`, `preview`, `master`: affected Turbo `typecheck`, `lint`, fast unit tests, `audit-theme-colors.mjs`, and deterministic `scripts/check-v2-guard.mjs` (blocks non-optional schema additions on populated tables, direct PostHog imports, and committed secrets).
  2. Enable GitHub branch protection on `v2` requiring `ci-pr.yml` green (takes ~2–4 min on GitHub runners — zero VPS load).
  3. Route Kilo bot ONLY on PRs **without** the `sol-reviewed` label, and enforce waiting for Kilo + resolving/dismissing all inline findings before merge (`sol-reviewed` PRs with logged R1–R2 Sol pass merge as soon as `ci-pr.yml` passes).
- **Measurable Outcome:** Pre-merge Kilo review capture jumps from `42.3%` -> `>=95%`; eliminates post-hoc P1 cleanup sweeps.

### Week-1 Upgrade 3: Roll Out 4-Tier Model Routing Matrix with Fast/Cheap Tier-0 (`BN-02`)
- **Effort:** 4 hours
- **Why:** **97.3%** of V2 tokens ran on frontier tiers (`gpt-6.2-sol`, `gemini-4-neon`), paying frontier prices for QA test runs (`345M` tok), docs (`58M`), repo exploration (`10M`), Doop HTML appends (`3,997` calls), and PR polling.
- **Implementation:**
  - Configure default routing in `AGENTS.md` / Takomi presets:
    - **Tier 0 (`gemini-flash` / `gpt-mini`, ~$0.055/M @ 95% cache):** ~33% of volume — QA test execution/log triage, feature docs, repo exploration, CSS/token swaps, Doop HTML edits, PR/board polling, R2 style checks.
    - **Tier 1 (`gpt-6.2-sol`, $0.27/M):** Core Convex/Next.js feature builds & R1–R2 `sol-loop` reviews.
    - **Tier 2 (`gemini-4-neon` / `gpt-6.3-astra`):** Lane planning, multi-hour autonomous orchestration.
    - **Tier 3 (`claude-opus-5-5` via native `claudeAgent` ONLY, <5% vol):** Architecture Council, hardest perf/concurrency/P0 race bugs. Retire `gpt-6-astra` (`$1.41/M`).
- **Measurable Outcome:** Cuts surviving API-equivalent spend by **-$175.67/sprint marginal** (`-$537/sprint` standalone routing-only) and speeds up mechanical subtasks 2–3x.

### Week-1 Upgrade 4: Pre-Build Discovery Gates — Clickable HTML Prototypes & 10-Row Finance Scenario Matrix (`BN-04`, `BN-11`)
- **Effort:** 4–6 hours
- **Why:** Wiring 30–80 full-stack files before visual/edge-case sign-off caused **47 UI rejections**, **21+ UX polish PRs (`+16.3k/-11.1k`)**, and **Mode B's 88.9% UI rewrite** (`#222 -> #255 -> #311`).
- **Implementation:**
  1. Add a lightweight `.agents/skills/prototype-first` recipe: for any UI change touching `>3` routes or a new modal/checkout/permissions flow, generate a 15-min single-file interactive HTML/Tailwind prototype (`docs/v2/prototypes/<feature>.html`) populated with realistic high-density Lagos school data (40 teachers, 400 students, multi-term arrears) + working Light/Dark toggle.
  2. Add an automated **Pre-John Self-Critique Gate** script (`scripts/pre-review-ui.mjs`): runs `audit-theme-colors.mjs` (must be 0 unapproved light-only colors), captures 1440px + 390px Light & Dark headless screenshots, and runs `unslop-gpt-ui` copy check BEFORE notifying John.
  3. Mandate a 1-page **10-Row Adversarial Scenario Matrix** for Finance/Billing, RBAC, and Academic state machines signed off via batch `Y/N/Edit` in the Decision Digest.
- **Measurable Outcome:** Cuts avoidable UI and finance rework PRs by **55%–60%** while preserving John's high visual and domain bar.

### Week-1 Upgrade 5: Parallelize Convex Vitest (`pool: 'forks'`) & Adopt Invariant-Only Test Policy (`BN-13`)
- **Effort:** 1 day
- **Why:** `packages/convex/vitest.config.ts` sets `fileParallelism: false`, serializing all 146 Convex test files (up to `506s` SIGTERM); meanwhile `@school/ui` has only 2 tests and `@school/auth` & `apps/www` have 0, while 3 purge PRs deleted `2,098` LOC of brittle tests.
- **Implementation:**
  1. Split pure unit tests (`fileParallelism: true`, `pool: 'threads'`) from `convex-test` integration suites (`pool: 'forks'`, `maxWorkers: 2–4`), since each `convexTest(schema)` creates an isolated in-memory runtime.
  2. Break the 3,145-LOC `billingLedger.integration.test.ts` and 3,018-LOC `resultPublication.integration.test.ts` into focused domain files (<500 LOC each).
  3. Add baseline contract tests for `@school/auth` and `@school/ui` primitives, and encode an **Invariant-Only Test Rubric** banning brittle DOM-structure/copy-duplication tests.
- **Measurable Outcome:** Cuts local/CI test runtime by ~60% (~3.2h/sprint saved) and eliminates write-then-prune test churn.

### Week-1 Upgrade 6: Parallelize Vercel Deploy Matrix & Batch Daily Promotion Train (`BN-16`)
- **Effort:** 3–4 hours
- **Why:** `scripts/deploy-vercel.mjs` loops serially (`for ... await deployProject()`), driving 120-minute workflow timeouts and 13–18 min blocking agent waits; 39 ad-hoc promotion PRs represented 23.4% of all V2 PRs.
- **Implementation:**
  1. Refactor `.github/workflows/deploy-vercel.yml` into a 2-job workflow: `plan` runs `detectAffectedApps()` -> `deploy` matrix job dispatches & polls affected apps concurrently (`fail-fast: false`).
  2. Replace ad-hoc promotion PRs with **1 scheduled daily `v2 -> preview -> pilot` bundle** (with explicit Tier-C human deploy approval).
- **Measurable Outcome:** Cuts multi-app deploy wall-time 70–85% (30–116m -> 5–8m on Pro) and shrinks promotion PR overhead by ~65%.

### Week-1 Upgrade 7: Automated Worktree GC Daemon, Deduplicated Skills & Nightly `REPO_MAP.md` (`BN-06`, `BN-15`, `BN-17`)
- **Effort:** 4 hours
- **Implementation:**
  1. Deploy `scripts/worktree-gc.mjs` on a daily systemd timer: cleans `.next` older than 24h, removes merged/idle worktrees older than 48h with zero uncommitted changes/active locks (cap `<=10`), prunes `[gone]` local branches, and bans `<repo>/tmp/` checkouts.
  2. Delete the 10 duplicated global skill folders (`244` files) from `.agents/skills/`, leaving only `melo-v2-guard` and `verify-melo`, plus a `.agents/skills/required-global-skills.json` check in `pnpm setup:dev`.
  3. Add a nightly `scripts/generate-repo-map.mjs` emitting a compact `<3K`-token `docs/v2/REPO_MAP.md` (Convex tables, exports, app routes, shared UI primitives) to slash `6,947` shell read/search calls (`8.52h`).

### Week-1 Upgrade 8: Async 2×/Day Decision Digest & Quiet Hours (`BN-03`, `BN-08`, `BN-09`)
- **Effort:** 2 hours
- **Implementation:** Establish **10:00 WAT** and **17:00 WAT** batched Decision Digests (structured A/B/C option cards with recommended defaults) and hard **23:00–08:00 WAT Quiet Hours**. Agents never stall on non-P0 prompts—they append a card to `docs/v2/DECISION_DIGEST.md` and immediately pick up the next Tier-A spec-packet.
