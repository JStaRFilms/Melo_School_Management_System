# Longer-Term Structural Improvements (Weeks 2–6)

These **5 compounding architectural upgrades** remove the remaining **12.7% of measured friction** while preventing technical debt, merge contention, and QA bottlenecks from returning as Melo scales past Pilot into General Production and 4x–5x concurrent multi-agent velocity.

---

### Upgrade 1: Modularize `schema.ts` & Auto-Generate Coverage/Purge/Seed Manifests (`BN-07`)
- **Timeline:** Weeks 2–3 (3–4 agent-days)
- **Problem:** Adding or modifying any Convex table today forces conflicting edits across **5 central files simultaneously**:
  1. `packages/convex/schemaCoverageRegistry.json` (`8,106` lines — **#1 conflict hotspot: 42 commits, 28 <=4h**)
  2. `packages/convex/schema.ts` (`5,128` LOC, `204` inline tables, `792` indexes, `9` `staged: true` — **#3 hotspot: 32 commits, 17 <=4h**)
  3. `packages/convex/_generated/api.d.ts` (`21,947` lines / `762 KB` — **#4 hotspot: 28 commits, 17 <=4h**)
  4. `packages/convex/functions/academic/tenantPurgeManifest.ts` (**26 commits, 15 <=4h** — hand-maintained despite its comment claiming it is generated!)
  5. `packages/convex/functions/academic/seed.ts` (**24 commits, 13 <=4h**)
- **Target Architecture:**
  1. Complete extraction of all 204 inline tables in `schema.ts` into ~12 domain modules (`schema/core.ts`, `schema/enrollment.ts`, `schema/billing.ts`, `schema/assessments.ts`, `schema/admissions.ts`, `schema/commercial.ts`, etc.), shrinking `schema.ts` to an ~80-line barrel.
  2. Replace monolithic `schemaCoverageRegistry.json` and hand-edited `TENANT_SCHOOL_TABLES`/`DEMO_SCHOOL_TABLES` with a typed `defineDomainTable({ table, ownership, demoReset, storage })` wrapper + deterministic `pnpm convex:sync-manifests` codegen script verified in `ci-pr.yml`.
  3. Backfill and unstage the **9 lingering `staged: true` indexes** on `origin/v2`.
- **Expected Impact:** Eliminates ~60% of parallel merge conflicts across `#1–#8` repo hotspots; cuts `convex_cli` error rate from `18.5%` -> `<=6%`.

### Upgrade 2: Decompose Top-4 Backend God-Files & Pre-Emit Internal Package `.d.ts` (`BN-05`, `BN-07`)
- **Timeline:** Weeks 2–4 (3–4 agent-days)
- **Problem:** **53 TypeScript files >=1,000 LOC** (`145` >=500 LOC) — led by `studentEnrollment.ts` (`4,721` LOC), `billing.ts` (`4,259` LOC, **#1 most-read file: 345 reads across 52 threads**), `splitBilling.ts` (`3,568` LOC, 176 reads), and `academicSetup.ts` (`3,427` LOC, 131 reads). Plus `0` of 6 internal packages emit `.d.ts` boundaries, forcing every app `tsc` to re-check raw backend source.
- **Target Architecture:**
  1. Split each 3,400–4,700 LOC monolith into cohesive `<500`-LOC domain modules (e.g., `billing/invoices.ts`, `billing/payments.ts`, `billing/receipts.ts`, `billing/relief.ts`, `billing/reconciliation.ts`), preserving public Convex function paths via thin barrel/adapter exports where external callers depend on them.
  2. Enable TypeScript Project References (`composite: true` / `tsc -b` or `tsup --dts`) on `@school/shared`, `@school/ui`, `@school/auth`, `@school/observability`, and `@school/convex` so app typechecks consume cached declaration boundaries.
  3. Evaluate Next.js 16 Turbopack (removing `--webpack` once `@school/observability/next-config` compatibility is verified).
- **Expected Impact:** Cuts `billing.ts`/`splitBilling.ts` multi-slice read turns by >50%, shrinks cold app `tsc` below 10s, and removes parallel edit collisions on `billing.ts` (15 `<=4h` collisions).

### Upgrade 3: Ephemeral-Port 7-App QA Runner & Close the 17-Module Stage-5 Maturity Gap (`BN-12`)
- **Timeline:** Weeks 3–4 (2–3 agent-days)
- **Problem:** `scripts/qa/core.mjs` hardcodes only **3 of 7 apps** (`admin:3102`, `teacher:3101`, `portal:3103`), takes global `wx` lockfiles serializing the entire VPS to 1 QA run, cold-boots `next dev --webpack` (120–180s), and mutates tracked `apps/admin/next-env.d.ts` — leaving **17 of 21 modules stuck at Stage 5** (`0` Stage 10).
- **Target Architecture:**
  1. Refactor `scripts/qa/core.mjs` & `supervisor.mjs` to allocate dynamic ephemeral port blocks (`3200 + slot*10`) per QA session, keeping exclusive backend locks ONLY for destructive `--allow-synthetic-writes` runs.
  2. Expand `APPS` attestation to cover all 7 apps (`platform`, `apply`, `sites`, `www` + existing 3) and boot against Turbo-cached builds (`next start`) or a warm server pool without dirtying `next-env.d.ts`.
  3. Run a dedicated pre-pilot Playwright verification campaign (and finish migrating the **62 unmigrated Admin/Teacher dark-mode files**) to move active Pilot modules from Stage 5 -> **Stage 6+ (Browser verified)** before general rollout.
- **Expected Impact:** Raises browser-verified module maturity from `9.5%` -> `>=85%` pre-pilot without re-introducing `DEVIATIONS.md` waiver theater.

### Upgrade 4: Ephemeral Local/Per-Lane Convex Dev Backends (`BN-07`)
- **Timeline:** Weeks 3–5 (2 agent-days)
- **Problem:** Sharing one normal-dev (`scrupulous-chinchilla-25`) and one isolated QA (`content-poodle-172`) Convex cloud target across 86 worktrees caused **333 `convex_error` failures** (`9.65h`) and multi-hour deployment-target ambiguity waits.
- **Target Architecture:** Adopt local ephemeral Convex backends (`npx convex dev --local`) or per-lane isolated dev slots for feature branch work and integration checks, reserving `content-poodle-172` strictly for gated pre-pilot QA and keeping `preview`/`pilot`/`master` behind Tier-C target guards.

### Upgrade 5: Session-UUID Cost Telemetry, Per-PR Cost Bot & Runaway Circuit Breakers (`BN-18`)
- **Timeline:** Weeks 4–6 (2 agent-days)
- **Problem:** `0/245` `takomi` sessions had `native_id` populated in `takomi_provider_bindings.json` (masking 88.5% of spend and `74.4M` `gpt-6.3-astra` tokens), `statev2.sqlite` grew to `2.93 GiB`, and zero automated runaway alerts existed when mega-threads burned `635M` tokens or ran `4.8h`.
- **Target Architecture:**
  1. Persist exact native session UUIDs per `(thread_id, run_id, model)` at run completion and add a monthly `statev2.sqlite` archive/VACUUM retention job (`<1.5 GiB`).
  2. Post an automated telemetry table (`tokens`, `cache_hit%`, `API-equiv $`, `runtime_min`, `model mix`) on every PR.
  3. Enforce automated pause-and-notify circuit breakers: single session **`>30M tokens`**, single run **`>20 min`**, cache hit **`<88%`**, or **`>25` consecutive reads with 0 edits**.
  4. Enforce a **Pilot Customer Pull Gate** before building new dark-flagged `preview` schema domains (avoiding another 24/65 dormant table burden).
