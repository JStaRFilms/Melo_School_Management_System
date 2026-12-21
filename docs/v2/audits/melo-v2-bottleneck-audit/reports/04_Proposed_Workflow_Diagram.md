# Proposed Workflow Diagram — Melo V2.5 AI-Native Delivery System

This diagram defines the **proposed Melo V2.5 operating model**, engineered to scale sustained agent concurrency from **1.51x -> 3.0x–4.5x**, compress active wall-clock delivery time by **-64%**, cut API-equivalent compute spend by **-44.0% (-34.2% tokens)**, and reduce John's active human minutes per substantive feature PR by **-47% (`26.4m -> 14.0m`)** with **<=5% late-night (`00:00–04:59 WAT`) interruptions**.

```mermaid
flowchart TD
    classDef auto fill:#ECFDF5,stroke:#146D59,stroke-width:2px,color:#064E3B
    classDef tierb fill:#DBEAFE,stroke:#2563EB,stroke-width:2px,color:#1E3A8A
    classDef tierc fill:#FEF3C7,stroke:#D97706,stroke-width:2px,color:#78350F
    classDef tier0 fill:#F3E8FF,stroke:#7C3AED,stroke-width:2px,color:#4C1D95

    DIG["TIER B: Async Batched Decision Digest (John)<br/>2x/day (10:00 & 17:00 WAT) | Quiet Hours 23:00-08:00 WAT<br/>Approves Spec Packets, Prototypes, Scenario Matrices, T3 Rules<br/>Auto-writes decisions into BUSINESS_RULES.md & ADRs"]:::tierb

    PRE["STAGE 1: Pre-Build Discovery Gate (Before Wiring Code)<br/>UI >3 routes: 15m Clickable HTML Prototype (high-density Lagos data)<br/>Finance/RBAC/Academics: 10-Row Adversarial Scenario Matrix<br/>Pre-John Gate: audit-theme=0, 1440+390px Light/Dark, unslop"]:::tierb

    Q["STAGE 2: Domain-Sliced Spec-Packet Queue<br/>5 Standing Lanes: Finance | Academics | UI | Ops/Gate | Infra<br/>Ephemeral 1-Task = 1-Thread | Auto-Rotate <180K Tokens<br/>Shared WORKSTREAM_STATE.md (Zero Eternal Mega-Thread)"]:::auto

    CTX["TIER A: Lean Tiered Context & Clean Worktrees<br/>Root AGENTS.md <=120 lines (<=5K tok) + Task-to-Doc Table<br/>Nightly REPO_MAP.md | Ephemeral Worktrees (GC <=10, No repo/tmp)"]:::auto

    MOD["STAGE 3: 4-Tier Model Routing + Auto-Failover<br/>Tier 0 (Flash/Mini, 33% vol): QA, Docs, Explore, CSS, Polls<br/>Tier 1 (gpt-6.2-sol): Core Coding + R1-R2 Sol-Loop<br/>Tier 2 (Neon / 6.3-Astra): Lane Orchestration<br/>Tier 3 (Native Opus 5.5 <5%): Arch Council, Perf, P0 Races<br/>Auto-Failover (takomi->codex_2->antigravity_2) | 2-Retry Cap"]:::tier0

    INF["INFRA FOUNDATION: 32-64 GiB RAM + 16 GiB Swap + flock<br/>3x-4.5x Safe Concurrency | 0 OOM Kills | Runaway Breaker (>30M tok)<br/>Modular schema/*.ts + Auto-Generated Coverage/Purge Manifests"]:::auto

    VER["STAGE 4: Fast Cached Local Verification<br/>next typegen (~2s) + Cached tsc (<15s) | Shared /var/cache/melo-turbo<br/>Forked Parallel Vitest (2-4 workers) | Local Ephemeral Convex Dev"]:::auto

    REV["STAGE 5: Risk-Tiered Guard & Capped Sol-Loop<br/>Lite Guard (<=150 LOC non-sensitive) | Full Guard (Domain-scoped)<br/>Sol-Loop Hard R2 Cap (Unresolved R2 -> Tier B Escalation Packet)"]:::auto

    CI["STAGE 6: GitHub Actions PR CI + Kilo Gate (v2 Protected)<br/>ci-pr.yml (~2-4m cloud): affected tsc, lint, unit, check-v2-guard<br/>sol-reviewed label -> skip duplicate Kilo | non-Sol -> wait & fix Kilo<br/>Zero <=5m Blind Merges (>=95% Pre-Merge Review Capture)"]:::auto

    QA2["STAGE 7: 2-Tier Verification & Zero-Conflict Deviations<br/>Per-PR: Cloud CI RTL/Convex/Theme (0 local VPS browser boot)<br/>Pre-Pilot Release Gate: Ephemeral-Port Playwright across all 7 apps<br/>Tier-A Auto-Authorized Synthetic QA (content-poodle)<br/>Per-PR Overrides -> PR Body ## Deviation (Retire DEVIATIONS.md churn)"]:::auto

    REL2["TIER C: Daily Promotion Train & Parallel Vercel Matrix<br/>1 Scheduled Daily v2 -> preview -> pilot Bundle<br/>Explicit Human Authorization Gate for Preview / Pilot / Production<br/>Parallel Affected-App Vercel Matrix (<5m) | Fire-and-Notify Async"]:::tierc

    DIG -->|"Batch Y/N/Edit"| PRE
    PRE -->|"Approved Spec + Prototype"| Q
    Q --> CTX
    CTX --> MOD
    MOD <--> INF
    MOD --> VER
    VER -->|"Fast fail (<15s)"| MOD
    VER --> REV
    REV -->|"R1-R2 blockers"| MOD
    REV -->|"Deadlock >R2 (10-line packet)"| DIG
    REV -->|"Pass"| CI
    CI -->|"CI/Kilo findings"| MOD
    CI -->|"Green -> Auto-merge T1/T2 to v2"| QA2
    QA2 -->|"Pre-pilot Playwright Green"| REL2
    QA2 -.->|"Escalation / Waiver"| DIG
    REL2 -.->|"Explicit Deploy Auth"| DIG
```

## Authority Separation Summary (How Concurrency Scales 3x Without Scaling John)

| Tier | Execution Mode | Concrete Responsibilities |
|---|---|---|
| **Tier A (Fully Automatic)** | Runs 24/7 with zero human prompts (`<=2` auto-retries, auto-failover across provider accounts) | Spec-packet pickup, worktree create/GC, `typegen`/`tsc`/lint/unit tests, R1–R2 Sol-loop, CI & Kilo wait/triage, synthetic QA (`content-poodle`, ephemeral ports), T1/T2 merges to `v2`, `REPO_MAP.md` & feature-doc sync. |
| **Tier B (Async 2×/Day Digest)** | Queued for **10:00 & 17:00 WAT**; agent switches to next ready spec-packet instead of blocking | Product/billing/academic rule locks, clickable HTML prototype / Doop approvals, new schema domain sign-off, R2 review deadlocks, pre-pilot QA waivers. |
| **Tier C (Explicit Auth Gate)** | Hard programmatic block; never auto-proceeds | Merges to `pilot` or `master`, Convex/Vercel deploys to Preview/Pilot/Production, non-synthetic DB migrations, live Paystack/Resend/Infisical production changes. |
