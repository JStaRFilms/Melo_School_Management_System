# Melo V2 — Comprehensive Development Bottleneck & Operational Efficiency Report

**Audit Date:** December 21, 2026 (Africa/Lagos, WAT / UTC+1)  
**Repository:** `https://github.com/JStaRFilms/Melo_School_Management_System` (`origin/v2` @ `9be35e00`)  
**Scope:** Strictly read-only forensic investigation of the full 23.03-day Melo V2 development cycle (`2026-11-28 15:02 WAT` – `2026-12-21 15:42 WAT`): **305 V2 core threads**, **1,453 runs (187.48 aggregate agent-hours / 124.27 wall-clock union hours)**, **271 subagents**, **30,752 API requests (5.977B tokens / $1,778.22 API-equiv)**, **19,188 bash commands**, **687 unique human messages (42.29h active chat / 66.80h total inferred)**, **167 merged PRs**, **86 active Git worktrees**, and all `origin/v2` governance, build, QA, and deployment configurations.

---

## Executive Verdict (Brutal Honesty)

Melo V2 shipped extraordinary scope in 23 days, **but it operated with ~35%–45% structural drag** that had almost nothing to do with LLM coding weakness:

1. **Zero (`0` of 88) failed V2 agent runs were model-capability failures `[Directly measured]`.** Forensic inspection of every `statev2.sqlite` run failure proves **57.9% of failed runtime (`6.74h`, 24 runs, including 12 of 21 deep-work kills >=10 min up to 66.5 min)** were **host Linux OOM kills (`oom_kill`)** on an **11.68 GiB RAM / 0.0 GiB swap** VPS running up to 8 concurrent agents (`3.74 GiB` idle RAM available -> ~478 MiB/agent!). Another **33.3% (`3.87h`, 58 runs)** were subscription quota walls. Even `claude-opus-5-5`'s raw 47.1% failure rate was 100% external (7 Antigravity third-party quota errors + 1 host `oom_kill`).
2. **Is John the largest bottleneck? NO as a product decision-maker; YES as an architectural single-point-of-failure — and ~65% of the "human bottleneck" was actually timid-agent/harness failure masquerading as human latency `[Measured + Derived]`.**
   - When asked genuine product questions (`9 of 32` `user_input` requests), John answered in **median 3.3 min (mean 9.6 min; 1.44h total = 6.5% of wait)**.
   - **93.5% (`20.66h / 22.10h`) of blocked `user_input` wait** came from **23 avoidable prompts**: 11 unnecessary permission prompts on synthetic QA/worktrees (`12.53h = 56.7%`, including 4.65h and 4.45h overnight stalls after John said he was going to sleep), 7 questions already answered in `AGENTS.md`/repo (`4.38h = 19.8%`), and 5 quota/env blocks (`3.74h = 16.9%`).
   - Meanwhile, funneling **48.7% of all human messages (337/692)** and **44.9% of runs (653/1,453)** through ONE 23-day mega-thread (`Plan Melo's Next Architecture`) created head-of-line serialization and **9 lossy context compactions**—three of which directly triggered amnesia stalls 6–21 minutes later! And pushing sub-5-minute PR merges (**50.9% <=5m; median 4.8m**) bypassed **57.7% (131/227)** of GitHub Kilo inline comments, leaking **7 escaped P1 bugs (`#353`)**.
3. **Inverted governance: heavy local ceremony paired with zero GitHub enforcement `[Directly measured]`.**
   - Locally, `AGENTS.md` forced every blank child thread through a **14–16 file mandatory pre-read chain (~35K–41K tokens)**—including **178 reads of the obsolete 9-person human org chart `docs/v2/TEAM_ONBOARDING.md`**! Including multi-turn cached re-transmission, those 15 governance docs burned **495.05M tokens ($100.73 = 8.28% of all V2 tokens)**.
   - Simultaneously, `.github/workflows/` has **ZERO PR CI workflows** (only manual `deploy-vercel.yml`), and **18 of 19 entries in `docs/v2/DEVIATIONS.md`** were repetitive browser QA waivers (`DEV-002`/`DEV-003`) turning a governance log into the **#5 merge-conflict hotspot in the repo** (21 commits, 16 within 4h) while leaving **17 of 21 modules stuck at Stage 5 (not browser-verified)**.
4. **Self-inflicted monorepo & build sabotage `[Directly measured]`.**
   - `turbo.json` wires `"typecheck": { "dependsOn": ["build", "^build"] }` AND disables `"cache": false` on `build`/`build:dev`, root `package.json` forces `--concurrency=1`, and every app's `build` script runs `rmSync('.next') && next build --webpack`—causing `pnpm typecheck` to delete cache, run a full webpack build (which typechecks ONCE), and then run `tsc --noEmit` a **SECOND time** over a 21,947-line `api.d.ts` (**median 91.5s, P90 235.2s, max 23.0 minutes**!).
   - `packages/convex/vitest.config.ts` sets `fileParallelism: false`, serializing all **146 Convex test files** on 1 thread (up to 506s SIGTERM).
   - **86 unreaped Git worktrees** (79 with `node_modules`, 32 nested inside `<repo>/tmp/`) and **372 local branches** have pushed the disk to **72% full** (55.7 GB left, with `statev2.sqlite` at 2.93 GiB).
5. **Reconciled, strictly non-double-counted improvement upside (Base Target) `[Derived]`:**
   - **Tokens saved:** **-2,041.3M tokens (-34.2%)** (Conservative `-27.3%` / Stretch `-40.4%`).
   - **API-Equivalent Compute Capacity Unlocked:** **-$782.76 / sprint (-44.0%)** (`₦1,095,081` CBN / `₦1,193,709` parallel; `-34.6%` to `-52.3%` range), driven by context/rework compression (`-$607.09`) + introducing a fast/cheap `gemini-flash`/`gpt-mini` Tier-0 model (`-$175.67` on surviving tokens; `-$537.42` standalone routing-only).
   - **Founder Time Saved:** **-18.54 hours total (-27.8% of 66.8h; -14.86h active chat = -35.1%)**, cutting active chat per substantive feature PR from **26.4m -> 14.0m (-47%)** and late-night `00:00–04:59 WAT` messages from **21.4% -> <=5%**.
   - **Agent Compute & Wall-Clock Delivery:** **-50.79 aggregate agent-hours (-27.1%)**, and lifting safe sustained concurrency from **1.51x -> 3.0x–3.5x** compresses total active wall-clock time from **124.27h -> ~44.5h (-64%)**.
   - **Cash P&L Ledger (strictly separated from API-equiv):** Because V2 runs on flat-rate subscriptions (**10.23x arbitrage**: `$224.98` cash vs `$1,778.22` API-equiv), upgrading VPS RAM (`+$35/mo`) while retiring overflow quota seats (`-$55/mo`) nets **+$20/month cash savings** while unlocking +52% quota headroom.

---

## 1. Category-by-Category Forensic Findings

### Category 1: Human Bottlenecks (42.29h Active Chat / 66.80h Total Inferred)

- **Work Decomposition across 687 Unique Messages (52,819 pure typed words) `[Measured + Derived]`:**
  - **(i) Must remain human-owned (44.7% msgs / 56.5% chat / 62.0% total = 41.4h):** Product vision (23), commercial/billing logic (81), visual taste (132), architectural tradeoffs (20), pilot bug discovery (16), dogfooding (21), substantive review (10), explicit production deploy authorization (4), plus kickoff/Doop/pilot UAT.
  - **(ii) Representable as persistent rules/defaults (13.4% msgs / 13.6% chat = 5.8h):** Branch/Vercel rules (25), dark-mode/First Bell token defaults (25), Sol-loop/provider routing (22), QA waiver/R2 evidence rules (20).
  - **(iii) Work agents could reliably perform (24.5% msgs / 18.0% chat = 7.6h chat / 9.6h total):** Literal `"continue"` stall nudges (41), quota/account switches & worktree checks (38), Dev/Infisical/port/RAM reminders (42), raw error pasting (25), mechanical `"merge!"` / Kilo pings (22).
  - **(iv) Avoidable friction / interruptions / handoffs (17.5% msgs / 11.9% chat = 5.0h chat / 10.0h total):** Unnecessary QA/Doop permission popups (27), blocked-agent handoffs (24), OOM/branch untangling (20), cross-thread re-explanations (17), status check-ins (32).
  - **Bottom Line:** **55.3% of John's messages (380/687)** and **43.5% of his active chat (18.4h)** should never have required human intervention.
- **Exhaustive Audit of All 32 `user_input` Runtime Requests (`22.10h` Wait) `[Directly measured]`:**
  - Genuine product decisions: **9 reqs (28.1%)**, **1.44h (6.5%)**, median **3.3m**, mean **9.6m**.
  - Unnecessary approvals/permissions: **11 reqs (34.4%)**, **12.53h (56.7%)** — led by `[28]` (4.65h overnight QA school edit), `[20]` (4.45h overnight temp QA token after John went to sleep), `[29]` (1.99h deploy re-confirmation 9 min after approval), and `[10–12, 14]` (asking 4x to open worktree threads).
  - Repo/rule-answerable questions: **7 reqs (21.9%)**, **4.38h (19.8%)** — led by `[22]` (2.36h asking whether to fix hardcoded light colors already mandated by `AGENTS.md`) and `[30]` (1.50h misreading a spec doc request as live Preview emails).
  - Environment/quota blockers: **5 reqs (15.6%)**, **3.74h (16.9%)** — led by `[01]` (2.96h Takomi quota reload).
- **Single Mega-Thread Serialization (`0b29b38a`):** Absorbed **48.7% of messages (337)**, **49.7% of active chat (21.04h)**, **44.9% of V2 runs (653)**, **58.0% of child threads (177)**, **9 compactions (37.2m)**, and **71.6% of `user_input` wait time (15.82h)**. Direct compaction-to-amnesia proof: Dec 12 20:07 compaction -> 6m later RR `[25]` (`expat giraffe`); Dec 17 00:39 compaction -> 21m later RR `[28]` (4.65h stall); Dec 17 21:17 compaction -> 8m later RR `[29]` (1.99h stall).

### Category 2: Agent Execution & Context Bottlenecks

- **Mandatory Pre-Read Tax (`495.05M` tokens / `$100.73` = 8.28% of V2) `[Measured + Derived]`:**
  - `packages/convex/_generated/ai/guidelines.md`: **278 reads across 183 threads** (`133.68M` tok / `$27.39`, incl. non-Convex UI/Doop threads!).
  - `docs/v2/ARCHITECTURE.md`: **191 reads (142 threads)** (`60.39M` tok / `$12.44`).
  - `.agents/skills/melo-v2-guard/SKILL.md`: **210 reads (129 threads)** (`47.02M` tok / `$9.46`).
  - `docs/v2/TEAM_ONBOARDING.md` (obsolete 9-person human org doc): **178 reads (141 threads)** (`22.44M` tok / `$4.62`).
  - Top 8 mega-code files (`billing.ts` 345 reads, `schema.ts` 223, `splitBilling.ts` 176): agents smartly sliced 99.5% of reads (`114.28M` tok / `$23.37`), so the pain was turn latency (6.6 reads/thread on `billing.ts`) rather than cold-read dumps.
- **Compactions & Handoffs:** **33 compactions** (`97.6m` pure stall, avg `378,652 -> 78,826` tokens = `-79.2%` context wipe) happened across just **7 long-lived threads** (`0b29b38a` 9, `Frontend BUILD` 9, `Design Thread` 6, `Website` 3, `Billing BUILD` 3, `Reports` 2, `Ledger` 1). **37 cross-provider handoffs** destroyed prompt cache (10x input-price jump from `$0.185/M` to `$1.85/M`).
- **Bimodal Delegation Dysfunction:** 3 giant stateful threads (`Frontend BUILD` 14.59h / 2 subagents, `Design Thread` 12.73h / 0 subagents, `Billing BUILD` 7.57h / 0 subagents) absorbed **54.5% of all compactions**, while **56 of 271 subagents (20.7%) lasted <2 minutes** (mostly tiny R2–R5 verification checks paying full cold-start doc taxes).
- **Exploration vs Review:** 42 of 52 `high_explore_zero_edit_threads` were legitimate read-only Sol reviews/audits; true exploration waste was **6,947 bash `shell_read_search` calls (`8.52h`, 449 failures, 193 exit-1 misses)** bypassing native tools, plus 3 PR-shipping threads doing 66 file reads just to push.
- **Review Diminishing Returns:** R1 Sol-loop achieved **86.8% blocker hit rate (33/38)** and **89 High catches** at only `2.78%` runtime. By contrast, **all 4 R5 passes found ZERO High or Medium findings**, and 4 of 5 R4 passes found zero—while R2–R5 fix-cycle tails consumed **172M–265M tokens (mid 218M / $60)**.

### Category 3: Workflow & Governance Bottlenecks

- **Zero GitHub Actions CI + Unprotected `v2` Merge:** `.github/workflows/` contains ONLY `deploy-vercel.yml`. Merging 50.9% of PRs in `<=5m` stranded **131/227 Kilo inline comments (57.7%)**, leaking **7 P1 bugs (`#353`)**.
- **`DEVIATIONS.md` Waiver Theater:** **18 of 19** entries were repetitive browser QA waivers (`DEV-002`/`DEV-003`) because `verify-melo` only supports 3 of 7 apps (`admin`, `teacher`, `portal`) and cannot safely boot local Webpack servers alongside agents on an 11.68 GiB VPS. Result: `DEVIATIONS.md` became the **#5 merge-conflict hotspot** (21 commits, 16 <=4h, broken numbering with `DEV-004` before `DEV-003`).
- **Policy Contradictions & Drift:**
  - `PreviewWorkflow.md:30` still mandates `[skip vercel]` default builds, contradicting `vercel.json` (`git.deploymentEnabled: false`) and `AGENTS.md:68` -> **118 cargo-cult `[skip vercel]` commits**.
  - `CLAUDE.md` was frozen on Day 0 (17 lines on `v2`, 7-line stub on non-`v2`), silently dropping observability, `pilot`, and deploy rules for Claude-harness agents.
  - `melo-v2-guard/SKILL.md` was frozen Nov 29 with stale line numbers (`billing.ts:1080`, `WorkspaceNavbar.tsx:177`) and missing `pilot` + `@school/observability`.
  - **10 of 12** `.agents/skills/` folders duplicate global Takomi skills (**244 files; 203 already drifted**).
  - Hardcoded single `Melo V2 Design Thread` URI in `AGENTS.md:23` serialized all Admin UI approvals through one 455K-compacting thread.

### Category 4: Technical, Infrastructure & Monorepo Bottlenecks (`34.47h` Direct Shell Tax)

| Pipeline Category | Calls | Wall Time | Fail % | Med / P90 / Max | Root Cause |
|---|---:|---:|---:|---|---|
| `convex_cli` | 1,010 | **9.65h** | 18.5% | 3.3s / 120.8s / 11.7m | Shared dev/QA target contention + 261-table schema validation (`333 convex_error`) |
| `typecheck_targeted` | 246 | **7.23h** | **27.6%** | 91.5s / 235.2s / **23.0m** | `turbo.json` `typecheck -> build` + `cache: false` + `rmSync('.next')` + `--concurrency=1` |
| `unit_integration_test` | 772 | **6.47h** | **25.1%** | 11.8s / 81.0s / 8.4m | `packages/convex/vitest.config.ts` `fileParallelism: false` (146 files serialized!) + SIGTERM |
| `lint` | 542 | **4.76h** | 11.8% | 15.5s / 58.9s / 20.9m | Uncached local lint + chained checks on RAM-starved VPS |
| `browser_qa_playwright` | 668 | **3.10h** | 16.3% | 0.6s / 38.7s / 12.9m | Fixed ports `3101-3103` lockfile serialization + cold `next dev --webpack` + `next-env.d.ts` mutation |
| `build_targeted` | 39 | **1.29h** | **33.3%** | 107.8s / 230.1s / 6.7m | Clean `.next` wipe + `--webpack` + uncompiled raw-TS internal packages |
| `pnpm_install` | 152 | **1.02h** | 5.3% | 13.6s / 36.9s / 8.0m | 86 unreaped worktrees (79 `node_modules`, 32 under `<repo>/tmp/`) |
| `vercel_deploy` | 304 | **0.95h** | 5.3% | 1.0s / 8.2s / **17.8m** | Serial `for ... await deployProject()` loop (120m timeout) + blocking `gh run watch` |

- **5-File Schema Merge-Conflict Cascade:** Any parallel table edit collides across `schemaCoverageRegistry.json` (**#1 hotspot**: 42 commits, **28 <=4h**), `schema.ts` (**5,128 LOC**, 32 commits, 17 <=4h, 9 `staged: true` indexes), `_generated/api.d.ts` (**21,947 LOC / 762 KB**, 28 commits, 17 <=4h), `tenantPurgeManifest.ts` (26 commits, 15 <=4h — hand-maintained despite its header claiming it is generated!), and `seed.ts` (24 commits, 13 <=4h). Plus **53 TS files >=1,000 LOC** (`studentEnrollment.ts` 4,721, `billing.ts` 4,259, `splitBilling.ts` 3,568, `academicSetup.ts` 3,427).

### Category 5: Product Discovery Bottlenecks

- **Late-Discovery Rework Cost:** ~28–32 PRs (`+17,700 / -14,300` LOC churn) across:
  1. **UI / First Bell rejections (47 rejections, 96 design changes, 21+ polish PRs):** Wiring 30–80 full-stack files before testing interactive layouts with realistic high-density Nigerian school data and dark mode (e.g., Staff Permissions `#342`, Classes `#364`, 67-file polish `#383`).
  2. **Mode B Split Billing edge-case cascade:** `SplitRoutingAndReceivables.tsx` suffered an **88.9% rewrite rate** across `#222 -> #255 -> #311` as partial-split proportionality, oldest-first arrears, single-tx multi-bill checkout, sponsor pools, and manual-vs-Paystack decoupling were discovered only after shipping.
  3. **Brittle test over-generation & purge:** 392 test files (only 2 in `@school/ui`, 0 in `@school/auth` & `apps/www`) forced 3 purge PRs (`#258, #324, #385`: `-2,098` LOC, `~167M` wasted tokens).
- **Preserving Discovery Without Reimplementation:** Replace blind full-stack first passes with (1) **15-min single-file clickable HTML prototypes** seeded with 40-teacher/400-student Lagos data + light/dark toggle, (2) **10-Row Pre-Build Adversarial Scenario Matrices** for finance/RBAC/academic state machines, (3) a living **`docs/v2/BUSINESS_RULES.md`** + 15-line ADRs, and (4) an automated **Pre-John Visual & Token Self-Critique Gate** (`audit-theme-colors.mjs = 0`, 1440px+390px light/dark screenshots, `unslop-gpt-ui`).

### Category 6: Model Economics & 10-Category Routing Policy (98.95% Session Coverage)

| Task Category | V2 Tokens | Current API ($) | Recommended Primary | Fast/Cheap Tier-0 (`flash`/`mini`) Share | Routed + Hygiene ($) | Saved ($) |
|---|---:|---:|---|---:|---:|---:|
| **UI Work** | 1,978.1M | $585.38 | `gpt-6.2-sol` (60%) | **35%** (Doop HTML, CSS, copy) | $309.29 | **-$276.09** |
| **Planning & Orch.** | 1,702.9M | **$669.19** | `gemini-4-neon` / `6.3-astra` (55%) | **30%** (PR poll, board, status) | $283.37 | **-$385.82** |
| **Implementation** | 1,448.8M | $331.88 | `gpt-6.2-sol` (75%) + `Opus 5.5` (5% native) | **20%** (CRUD, manifests) | $264.77 | **-$67.11** |
| **QA & Verification** | 344.6M | $63.94 | `gemini-flash` / `gpt-mini` (65%) | **65%** (runners, logs, smoke) | $37.13 | **-$26.81** |
| **Review & Audits** | 226.6M | $56.98 | `gpt-6.2-sol` (55% R1–R2) + `Opus` (5%) | **40%** (style/token/R2 nits) | $34.29 | **-$22.69** |
| **Debugging** | 136.7M | $31.32 | `gpt-6.2-sol` (50%) + `Opus` (10% P0) | **40%** (log grep, repro) | $23.37 | **-$7.95** |
| **Documentation** | 57.9M | $10.23 | `gemini-flash` / `gpt-mini` (85%) | **85%** (feature docs, PR notes) | $4.07 | **-$6.16** |
| **Repo Exploration** | 9.9M | $1.89 | `gemini-flash` / `gpt-mini` (90%) | **90%** (codebase discovery) | $0.65 | **-$1.24** |
| **Architecture** | 5.1M | $2.87 | `Opus 5.5` + `Neon` Council (80%) | **0%** (never downgrade) | $1.97 | **-$0.90** |
| **Research** | 3.7M | $0.73 | `gemini-flash` / `gpt-mini` (80%) | **80%** (API/lib lookups) | $0.31 | **-$0.42** |
| *Unmatched Residual* | *63.0M* | *$23.82* | *Fix session-UUID logging* | *30%* | *$11.98* | *-$11.84* |
| **TOTAL (23-Day Sprint)** | **5,977.3M** | **$1,778.22** | **4-Tier Complexity Routing** | **~33% Tier-0 Volume** | **$971.21** | **-$807.01 (-45.4%)* ** |

*\*Specialist 2's bottom-up routing+hygiene model (`-$807.01 / -45.4%`) aligns tightly with our conservative non-double-counted disjoint waterfall Base Target (`-$782.76 / -44.0%`, range `-$615.39` to `-$930.01`).*

---

## 2. Pareto 80/20 Concentration & Ranked Bottleneck Summary

Out of **18 deduplicated bottlenecks** (`BN-01` through `BN-18`), **Top 5 drive 49.3% of total friction (59.1% of economic value)** and **Top 10 drive 74.9% of total friction (80.1% of economic value)**:

| Rank | ID | Sev | Horizon | Bottleneck | Score | Cum % | Marginal Human | Marginal Agent | Marginal Tokens | Marginal API ($) |
|---:|---|---|---|---|---:|---:|---:|---:|---:|---:|
| **1** | **BN-04** | P0 | Week 1 | Wiring Full UI Before Interactive Visual/Copy Sign-Off | 65.4 | 11.4% | 179.0m | 5.87h | 319.2M | $99.80 |
| **2** | **BN-03** | P0 | Day 1 + Wk 1 | Single Mega-Thread Control Tower & Compaction Amnesia | 58.5 | 21.5% | 127.9m | 4.77h | 248.3M | $87.78 |
| **3** | **BN-01** | P0 | Day 1 + Wk 1 | VPS Memory Starvation (11.68 GiB / 0 Swap) OOMs & Quotas | 57.7 | 31.6% | 93.8m | 8.44h | 227.9M | $72.07 |
| **4** | **BN-08** | P0 | Day 1 + Wk 1 | Human-as-Daemon Mechanical Chores & Late-Night Babysitting | 52.4 | 40.7% | 247.2m | 1.47h | 57.6M | $17.56 |
| **5** | **BN-02** | P0 | Week 1 | Zero Fast/Cheap Model Tier (Frontier Used for Mechanical Work) | 49.8 | **49.3%** | 21.3m | 2.57h | 0.0M* | **$175.67** |
| **6** | **BN-11** | P1 | Day 1 + Wk 1 | Late Discovery of Nigerian School Finance / Mode B Edge Cases | 35.6 | 55.5% | 85.2m | 3.67h | 155.2M | $48.05 |
| **7** | **BN-05** | P0 | Day 1 + Wk 1 | Turbo Double-Typecheck & Clean-Build Nuke Trap | 31.2 | 60.9% | 17.0m | 4.77h | 102.0M | $31.42 |
| **8** | **BN-07** | P0 | Weeks 2–4 | Convex CLI Contention, Schema Monolith & 4-File Conflicts | 29.4 | 66.0% | 34.1m | 3.30h | 115.3M | $33.27 |
| **9** | **BN-06** | P0 | Day 1 | Mandatory 14-File Pre-Read Governance Tax (~35K Tok/Thread) | 25.6 | 70.5% | 12.8m | 1.32h | 288.2M | $60.99 |
| **10** | **BN-09** | P0 | Day 1 | Timid Agents Blocking Overnight on Unnecessary QA/Worktree Perms | 25.6 | **74.9%** | 59.7m | 0.88h | 39.9M | $12.01 |
| *11–18* | *BN-10..18* | *P0–P2* | *Day 1–Wk 4* | *CI/Kilo Gate, QA Runner/DEVIATIONS, Serial Vitest, R3–R5 Sol, Worktrees, Serial Vercel, Design Gate, Dark Scope* | *144.4* | *100.0%* | *234.4m* | *13.73h* | *487.7M* | *$144.14* |
| — | **TOTAL** | — | — | **Strictly Non-Double-Counted Base Target (18 Items)** | **575.6** | **100.0%** | **1,112.4m (18.54h)** | **50.79h** | **2,041.3M** | **$782.76** |

*\*`BN-02` is pure unit-price routing on post-compression surviving tokens (0.0M token volume double-counted).*

---

## 3. Target Operating Model: "Melo V2.5 AI-Native Delivery System"

Designed to scale sustained concurrency from **1.51x -> 3.0x–4.5x** while cutting John's active human minutes per feature by **-40% to -55% (`26.4m -> 12–15.8m`)**:

1. **Task Assignment:** Domain-sliced 1-page Spec-Packet Queue (`docs/queue/<domain>/*.spec.md`) with Risk Tier (`T1/T2/T3`), owned path globs, and mandatory pre-build prototypes/scenario matrices for `T2/T3`.
2. **Agent Ownership:** Replace the 1 mega-thread with **5 Standing Domain Lanes** (`Finance`, `Academics`, `UI/Design`, `Ops/Gate`, `Infra/Release`), using ephemeral 1-task = 1-thread execution rotated strictly before 180K tokens.
3. **Model Routing:** 4-tier routing (`Tier 0` flash/mini 33% vol; `Tier 1` `gpt-6.2-sol` core coding & R1–R2 reviews; `Tier 2` `gemini-4-neon` / `gpt-6.3-astra` orchestration; `Tier 3` native `claude-opus-5-5` <5% vol for architecture/perf/P0).
4. **Context Sharing:** Lean `<=120`-line `AGENTS.md` (`<=5K` tok) with Task-to-Doc Routing Table + nightly `REPO_MAP.md` + delete 10 duplicated `.agents/skills/` folders.
5. **Persistent Project Knowledge:** Living `docs/v2/BUSINESS_RULES.md` + `docs/v2/OPERATIONS_DEFAULTS.md` + 15-line ADRs updated automatically whenever John locks a decision.
6. **Parallel Execution:** 32–64 GiB RAM VPS (+ 8–16 GiB swap/zram), `flock` build/test semaphore, `next typegen` + shared host Turbo cache (`/var/cache/melo-turbo`), post-merge worktree GC (cap `<=10` worktrees).
7. **Branch Coordination:** Trunk-based `v2` + auto-generated `schemaCoverageRegistry` & `tenantPurgeManifest` + modularized `schema/*.ts` + 1 daily batched `v2 -> preview -> pilot` promotion train.
8. **Automatic Review:** Risk-tiered `melo-v2-guard` (`Lite` vs `Full`) + hard **R2 cap** on `sol-loop` + required GitHub Actions `ci-pr.yml` (~2–4m) + Kilo wait/triage on non-`sol-reviewed` PRs.
9. **QA:** Per-PR automated RTL/Convex/theme CI checks + pre-pilot `verify-melo` on ephemeral port blocks covering all 7 apps + PR-body `## Deviation` blocks replacing central `DEVIATIONS.md` conflicts.
10. **Exception Handling:** Automatic provider failover (`takomi -> codex_2 -> antigravity_2`), 2-retry cap, and 10-line Structured Escalation Packets on retry 3.
11. **Human Escalation:** Async batched **Decision Digest** (2×/day: **10:00 & 17:00 WAT**) + hard **23:00–08:00 WAT Quiet Hours** (agents queue non-P0 option cards and pivot to the next spec-packet).
12. **Release Management:** Path-filtered parallel Vercel matrix deploys (`<5m`), banned synchronous `gh run watch`, explicit human release gates only at `pilot`/`master`.
13. **Cost Monitoring:** Session-UUID telemetry persistence + automated per-PR cost comment + runaway circuit breakers (`>30M tok/session`, `>20m run`, `<88% cache hit`).

### Three-Tier Authority Matrix
- **Tier A — Fully Automatic (Zero Human Prompts):** Spec-packet pickup, worktree create/cleanup, `typegen`/`tsc`/`lint`/unit tests, Sol-loop R1–R2, waiting/fixing Kilo comments, synthetic-only QA on `content-poodle` (ephemeral ports), provider auto-failover, merging green `T1/T2` PRs into `v2`, `REPO_MAP.md` & feature-doc sync.
- **Tier B — John's Decision (Batched 10:00 / 17:00 WAT Digest):** New commercial/billing/academic business rules, net-new top-level page HTML prototype / Doop sign-off, new schema domains, `T3` security exceptions, Sol-loop deadlocks past R2, any pre-pilot QA waiver.
- **Tier C — Explicit Production / Deployment Authorization (Hard Block):** Any merge to `pilot` or `master`, any Convex/Vercel deploy to Preview (copied real data), Pilot, or Production, non-synthetic DB migrations/backfills, Paystack live keys, Resend outbound production flags, or live rollbacks.
