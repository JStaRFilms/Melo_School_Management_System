# Current Workflow Diagram — Melo V2 Actual Delivery Pipeline (Measured Nov 28 – Dec 21, 2026)

This diagram maps the **actual, empirically measured** Melo V2 engineering pipeline, highlighting every serialization pinch point, failure loop, and hidden critical-path delay uncovered in `statev2.sqlite`, Git history, and `origin/v2` configs.

```mermaid
flowchart TD
    classDef crit fill:#FDE8E8,stroke:#C83E37,stroke-width:2px,color:#7F1D1D
    classDef warn fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef ok fill:#ECFDF5,stroke:#146D59,stroke-width:2px,color:#064E3B
    classDef human fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A

    J["John (Founder / PO)<br/>687 unique msgs | 42.3h chat | 66.8h total<br/>21.4% during 00:00-04:59 WAT"]:::human

    M["STAGE 1: Single Mega-Thread Control Tower<br/>Plan Melo's Next Architecture (0b29b38a)<br/>48.7% human msgs | 44.9% runs (653) | 9 compactions<br/>510 active wait gaps (86.2h) + 78 extended blocks (243.8h)"]:::crit

    D["Hardcoded Synchronous Design Thread<br/>AGENTS.md:23 single URI (409dc34b)<br/>6 compactions @ 455k tok | 29.7m fail | 61.9m rollback"]:::crit

    S["STAGE 2: Blank Child Worktree & Pre-Read Tax<br/>86 unreaped worktrees (79 node_modules, 32 in repo/tmp)<br/>14-16 mandatory docs (~35K-41K tok) read 2,256x<br/>495.05M tok ($100.73) incl. obsolete TEAM_ONBOARDING (178x)"]:::crit

    C["STAGE 3: Full-Stack Implementation & UI Wiring<br/>108.6h agg runtime | 97.3% frontier models (0% Tier-0)<br/>Wired 30-80 files before visual/edge-case sign-off<br/>53 god-files >=1k LOC | 5-file schema conflict cascade"]:::warn

    OOM["HOST WALL: 11.68 GiB RAM / 0.0 GiB Swap<br/>3.74 GiB idle free vs 8 peak agents (~478 MiB/agent)<br/>24 OOM run kills (6.74h = 57.9% fail hrs) + 35 bash OOMs<br/>58 quota fails (3.87h) -> 37 cache-destroying handoffs"]:::crit

    V["STAGE 4: Local Verification Trap (Zero Cloud CI)<br/>turbo typecheck -> rmSync('.next') + next build --webpack<br/>cache: false | --concurrency=1 | double-typecheck<br/>tsc med 91.5s / max 23.0m (27.6% fail)<br/>Vitest fileParallelism:false (146 files serial, 506s max)<br/>Convex CLI 9.65h (333 errors, 18.5% fail)"]:::crit

    R["STAGE 5: Local Sol-Loop Review<br/>R1-R2: HIGH ROI (86.8% hit rate, 89+7 High catches)<br/>R3-R5 Tail: 22 passes (0 High in R5) + 56 <2m subagents"]:::ok

    P["STAGE 6: Unprotected PR Open & Fast Merge<br/>0 GitHub Actions CI | 0 branch protection on v2<br/>Median merge 4.8m (50.9% <=5m, 38.9% <=2m)"]:::crit

    K["POST-MERGE FAILURE: GitHub Kilo Bot Blindspot<br/>57.7% (131/227) inline comments arrive AFTER merge<br/>0 replies -> 7 escaped P1 bugs -> Dec 15 audit (#353)"]:::crit

    QA["STAGE 7: Local Browser QA & Waiver Theater<br/>3/7 apps only | Fixed ports 3101-3103 lockfile<br/>Mutates next-env.d.ts | 17.58h ops/QA user_input waits<br/>18/19 DEVIATIONS.md entries = QA waivers (#5 conflict)<br/>17 of 21 modules stuck at Stage 5"]:::crit

    RW["LATE DISCOVERY REWORK LOOP<br/>47 UI rejections | 21 UX polish PRs (+16.3k/-11.1k)<br/>Mode B 88.9% UI rewrite | 3 test-purge PRs (-2,098 LOC)<br/>32/128 (25.0%) eng PRs = avoidable rework"]:::crit

    REL["STAGE 8: Manual Promotion & Serial Vercel Deploy<br/>39 promotion PRs (23.4% of 167)<br/>Serial 7-app loop (120m timeout) | 17.8m blocking watch<br/>118 cargo-cult [skip vercel] commits (PreviewWorkflow drift)"]:::warn

    J -->|"337 msgs / 41 'continue' nudges<br/>38 quota switches / 15 RRs"| M
    M --> D
    M -->|"192 subagents (70.8%)"| S
    D -->|"Unmigrated tokens / late visual sign-off"| C
    S --> C
    C -->|"35 OOMs / 58 quotas"| OOM
    OOM -.->|"Manual restart / provider handoff"| J
    C --> V
    V -->|"21.1% verify fail -> retry"| C
    V --> R
    R -->|"R1-R2 blockers (86.8%)"| C
    R -->|"R3-R5 churn (22 passes)"| C
    R -->|"R1/R2 clean"| P
    P -->|"Merged <=5m"| K
    P --> QA
    QA -->|"23/32 avoidable user_input (20.66h)"| J
    QA -->|"Waived via DEV-002/003"| REL
    K -.->|"Escaped P1 cleanup (#353)"| RW
    QA -.->|"Pilot dogfooding catches"| RW
    RW -.->|"Reimplementation"| M
    REL -->|"142 branch/deploy msgs"| J
```

## Critical Path Serialization Summary (Why Avg Concurrency Stalled at 1.509x)

Despite hitting **8 simultaneous agents** at peak (`2026-12-15 12:07 WAT`), **63.8% (`79.27h / 124.27h`)** of all active wall-clock time ran strictly at **concurrency = 1**. Five physical and workflow walls forced parallel capacity back into a serial pipe:
1. **Human/Thread Funnel (`BN-03`, `BN-08`, `BN-09`):** One eternal mega-thread + 20.66h of avoidable overnight `user_input` waits halted dispatch whenever John slept or stepped away.
2. **RAM Ceiling (`BN-01`):** `3.74 GiB` available RAM with `0 B` swap killed any >2 concurrent heavy Node/webpack/vitest builds.
3. **Clean-Build Double-Typecheck (`BN-05`):** `--concurrency=1` + `cache: false` + `rmSync('.next')` turned routine checks into 91s–23m serial walls.
4. **Central File Contention (`BN-07`, `BN-12`):** `schemaCoverageRegistry.json` (28 touches `<=4h`), `schema.ts` (17), `api.d.ts` (17), `DEVIATIONS.md` (16), and `tenantPurgeManifest.ts` (15) forced serial rebasing.
5. **Fixed-Port QA & Serial Vercel Deploy (`BN-12`, `BN-16`):** Single-port lockfiles (`3101–3103`) allowed only 1 QA session per machine, and `deploy-vercel.mjs` polled 7 apps sequentially.
