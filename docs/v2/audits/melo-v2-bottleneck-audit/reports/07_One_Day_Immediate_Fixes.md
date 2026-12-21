# Immediate Fixes Achievable in One Day (<= 8 Hours Total Effort)

These **8 concrete, zero-application-risk operational fixes** can be executed in a single working day. Together they immediately eliminate the **OOM kill cliff**, **93.5% of avoidable `user_input` overnight stalls**, **65–75% of the mandatory pre-read token tax**, **R3–R5 Sol-loop churn**, **86-worktree disk pressure**, and **18–23 minute double-typecheck walls**—unlocking **~40%+ of total audit savings on Day 1**.

---

### Fix 1: Add 16 GiB Swapfile + 6 GiB zram + Standardized `NODE_OPTIONS` (30 min | Solves `BN-01` OOM Cliff)
- **Why:** Host has `11.68 GiB RAM` (`3.74 GiB` idle free) and **`0.0 GiB` swap** — directly causing **24 `oom_kill` agent runs (`6.74h` = 57.9% of failed runtime)** and **35 bash OOM kills**.
- **Action (Host Ops):**
  ```bash
  sudo fallocate -l 16G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  sudo sysctl -w vm.swappiness=20
  # Optional zram (zram-generator / modprobe zram) + export NODE_OPTIONS="--max-old-space-size=2048" in shell profile
  ```
- **Verification:** `free -h` shows `Swap: 16Gi` and `sysctl vm.swappiness` returns `20`.

### Fix 2: Deploy Lean Tiered `AGENTS.md` + `CLAUDE.md` Pointer + Remove `TEAM_ONBOARDING.md` (1.5 hrs | Solves `BN-06`, `BN-09`, `BN-17`)
- **Why:** Current `AGENTS.md` forces 14–16 docs (~35K–41K tokens) on every blank child thread (**495.05M tokens / $100.73** across 2,256 reads, including **178 reads of obsolete `TEAM_ONBOARDING.md`**), hardcodes 1 eternal Design Thread URI, and leaves QA/worktree autonomy ambiguous (**20.66h** avoidable `user_input` wait).
- **Action:** Apply the exact before/after revision in [11_Proposed_Rule_and_Instruction_Revisions.md](../reports/11_Proposed_Rule_and_Instruction_Revisions.md) Section 1:
  - Replace the 14-file wall with `<=120`-line Always-On Invariants + Task-to-Doc Routing Table (`guidelines.md` ONLY when touching `packages/convex/**`).
  - Embed the **3-Tier Authority Matrix** explicitly pre-authorizing Tier-A synthetic QA (`content-poodle`), worktree/thread spawning, and `sol-loop` without asking, plus banning non-P0 `user_input` pauses during `23:00–08:00 WAT`.
  - Remove hardcoded `t3-thread://v2/...` Design Thread URI; scope Doop approval to net-new top-level pages/IA changes.
  - Replace `CLAUDE.md` with `@AGENTS.md` pointer.
- **Verification:** `wc -l AGENTS.md` <= 120; new child thread reads <= 2 docs before first edit.

### Fix 3: Decouple `typecheck` from `build` Using `next typegen` + Shared Turbo Cache (2 hrs | Solves `BN-05`)
- **Why:** `turbo.json` sets `"typecheck": {"dependsOn": ["build", "^build"]}` + `"cache": false`, and apps run `rmSync('.next') && next build --webpack`, causing median **91.5s** and max **23.0m** typechecks (double-typechecking!).
- **Action:**
  - In all 7 `apps/*/package.json`: add `"typegen": "next typegen"`, set `"typecheck": "next typegen && tsc --noEmit"`, and remove `rmSync('.next')` from default `"build"` (move to `"clean"`).
  - In `turbo.json`: add cacheable `"typegen"` task (`"outputs": [".next/types/**"]`), change `"typecheck"` to `"dependsOn": ["typegen", "^typecheck"]` with `"outputs": [".cache/tsconfig.tsbuildinfo"]`, and remove `"cache": false` on `build` (verifying env allowlist).
  - Export `TURBO_CACHE_DIR=/var/cache/melo-turbo` on the VPS so all worktrees share cache hits immediately.
- **Verification:** `time pnpm --filter @school/admin typecheck` drops from ~91s -> `<20s` cold / `<3s` cached.

### Fix 4: Prune 75+ Orphaned Git Worktrees & `<repo>/tmp/` Checkouts + Enable GitHub Auto-Delete Branches (1 hr | Solves `BN-15`)
- **Why:** **86 active worktrees** (32 nested under `<repo>/tmp/`, 79 with `node_modules`, 18 with `.next`), **372 local / 305 remote branches**, disk **72% full** (55.7 GB left).
- **Action:**
  - Verify zero uncommitted changes in each merged/idle worktree older than 48h, remove via `git worktree remove <path>` + `git worktree prune`, clear nested `<repo>/tmp/*` checkouts, and run `git fetch --prune`.
  - In GitHub repo settings: enable **"Automatically delete head branches"** on PR merge.
- **Verification:** `git worktree list | wc -l` drops from `86` -> `<=10`; `df -h /` recovers 20–40+ GB.

### Fix 5: Add Host-Wide `flock` Heavy-Build Semaphore (45 min | Solves `BN-01`, `BN-05`)
- **Why:** Even with swap, 6 concurrent `tsc`/`vitest`/`next build` processes thrash CPU and I/O on a 6-vCPU host.
- **Action:** Add a 25-line `scripts/with-build-slot.sh` acquiring one of `N` `flock` slots (`/tmp/melo-heavy-slot-{1,2}.lock`, `N=2` on 12 GiB host, `N=4` after RAM upgrade) and wrap root `typecheck`, `build`, and `test` scripts.
- **Verification:** Launching 4 concurrent `pnpm typecheck` processes queues cleanly at 2 active slots with zero OOMs.

### Fix 6: Hard-Cap `sol-loop` at Round 2 & Ban Synchronous `gh run watch` (45 min | Solves `BN-14`, `BN-16`)
- **Why:** All 4 R5 review passes found **0 High/Med issues** (172M–265M tok tail), 56 subagents lasted `<2m`, and `gh run watch` blocked orchestrator turns up to **17.8 minutes**.
- **Action:** Update `sol-loop` / `AGENTS.md` to cap automated rounds at **R2** (escalate unresolved R2 blockers with a 10-line diff packet), ban spawning cold subagents for `<2m` micro-verifications, and ban synchronous `gh run watch` in favor of `gh workflow run` + async status check.

### Fix 7: Retire Central `DEVIATIONS.md` Waiver Churn & Fix `PreviewWorkflow.md` Contradiction (1 hr | Solves `BN-12`, `BN-16`)
- **Why:** 18/19 `DEVIATIONS.md` entries were repetitive QA waivers (#5 conflict hotspot: 16 `<=4h` collisions); `PreviewWorkflow.md:30` still mandates `[skip vercel]`, causing 118 cargo-cult commits.
- **Action:** Add `.github/PULL_REQUEST_TEMPLATE.md` containing a structured `## Deviation` block + GitHub label `deviation-approved` for per-PR overrides; update `PreviewWorkflow.md:30` to reference `vercel.json` (`git.deploymentEnabled: false`) + `deploy-vercel.yml` + the 4-branch model (`v2/pilot/preview/master`).

### Fix 8: Initialize `docs/v2/OPERATIONS_DEFAULTS.md`, `BUSINESS_RULES.md`, `WORKSTREAM_STATE.md` & Split the Mega-Thread (1 hr | Solves `BN-03`, `BN-08`, `BN-11`)
- **Why:** 48.7% of human messages went through 1 eternal thread (`0b29b38a`), 92 messages repeated operational defaults across 12–18 threads, and compactions erased locked business rules.
- **Action:** Seed the 3 compact 1-page canonical markdown registries from V2's reconciled rules (`Mode B proportional split`, `oldest-first arrears`, `branch-to-Convex-to-Vercel matrix`, `active workstream table`) and retire eternal mega-thread `0b29b38a` in favor of 5 domain-scoped lanes rotating every `<180K` tokens.
