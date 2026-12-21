# Token accounting report: Multi-store telemetry reconciliation and waste audit

**Primary datasets:** [token_accounting_summary.json](../data/token_accounting_summary.json), [token_by_model.csv](../data/token_by_model.csv), [token_by_session.csv](../data/token_by_session.csv), [agent_tree_and_deep_metrics.json](../data/agent_tree_and_deep_metrics.json).

## 1. Multi-store reconciliation & deduplication `[Directly measured]`

Reconciling five local telemetry stores (`scripts/03_extract_tokens_and_timeline.py`) with exact `response_id`/`dedupeKey` AND `(session_id, ts_ms, uncached, cached, out)` signature deduplication eliminated 254 cross-store Codex duplicate requests (caught during Independent Sceptical Review) and resolved all 2,869 empty-model Antigravity rows via per-database `modelId` tables:

| Telemetry source | Files/DBs scanned (all projects) | Raw records (all projects) | Deduplicated V2 core requests | V2 sessions | V2 core tokens | V2 API equiv (USD) |
|---|---:|---:|---:|---:|---:|---:|
| `scan_cache:takomi` | 529 | 45,265 | **25,437** | 241 | 4,748,518,121 | $1,346.91 |
| `scan_cache:codex` | 55 | 3,193 | **97** | 2 | 7,567,651 | $5.78 |
| `scan_cache:claude` | 22 | 781 | **163** | 3 | 33,090,121 | $13.26 |
| `antigravity_cache` | 138 | 25,784 | **4,325** | 41 | 1,075,503,627 | $393.53 |
| `codex_archived_direct` | 55 | 1,415 | **730** | 22 | 112,609,765 | $18.74 |
| **TOTAL V2 CORE (UNIQUE SESSIONS)** | — | — | **30,752** | **309** | **5,977,289,285** | **$1,778.22** |

*Note: Multi-source session sums slightly exceed unique V2 sessions (`309`) where a session spanned multiple providers/models. Zero `codex_t3_direct` records survived deduplication into `v2_core` because active `codex_2` Melo V2 sessions were already captured via `scan_cache:codex`/`codex_archived_direct` (preventing double-counting).*

### Accounting integrity verified from `usagePricing.ts`
1. **No reasoning double-counting:** `outputTokens` (11,849,864) already includes `reasoningTokens` (2,882,680); reasoning is never billed twice.
2. **No 1-hour cache-write double-counting:** `cacheCreation1hTokens` (518,774) is a subset of `cacheCreationTokens` (518,774).
3. **Zero parent-child double-counting:** All 269 `app_owned` subagents use independent native session IDs (zero parent-child native ID overlap).

## 2. Headline token totals (V2 core vs overlap sensitivity) `[Directly measured]`

| Token bucket | Melo V2 Core (`v2_core`) | Share of total | V2 + Overlap Sensitivity (incl. Nov 29–Dec 4 V1 maint.) |
|---|---:|---:|---:|
| Uncached input tokens | 280,990,294 | 4.70% | 292,317,944 |
| Cached input tokens (reads) | 5,683,930,353 | **95.09%** | 5,917,509,234 |
| Cache write tokens (5m + 1h) | 518,774 | 0.01% | 518,774 |
| Output tokens (incl. reasoning) | 11,849,864 | 0.20% | 12,847,512 |
| ↳ *Reasoning tokens (subset of output)* | *2,882,680* | *(24.3% of output)* | *3,177,559* |
| **TOTAL TOKENS** | **5,977,289,285** | **100.00%** | **6,223,193,464** (+4.1%) |
| **Prompt cache hit rate** | **95.28%** | — | **95.28%** |
| **Commercial API equivalent (USD)** | **$1,778.22** | — | **$1,846.86** (+3.9%) |
| **Prompt cache savings (USD)** | **$15,501.90** | — | **$16,047.13** |

*Context repetition effect:* Average tokens per API request = **194,371** (184,831 cached prefix + 9,137 uncached input + 385 output) `[Derived]`.

## 3. Token consumption by phase (exact per-request WAT timestamps) and domain

### By development phase (per-request WAT date — zero multi-day session-start distortion) `[Directly measured]`

| Development phase (Africa/Lagos WAT) | API requests | Total tokens | % tokens | API equiv (USD) |
|---|---:|---:|---:|---:|
| Phase 1: Planning, Council & Foundation (Nov 29 - Dec 3) | 1,361 | 196,623,713 | 3.3% | $69.32 |
| Phase 2: Core Backend & First Bell Wave 1 (Dec 4 - Dec 8) | 6,450 | 1,103,210,979 | 18.5% | $332.99 |
| Phase 3: Full Module Expansion, Mode B & Audits (Dec 9 - Dec 13) | 14,142 | 3,003,716,413 | 50.3% | $916.82 |
| Phase 4: Multi-Class Billing, UX Polish & Prod Cutover (Dec 14 - Dec 17) | 7,877 | 1,496,142,644 | 25.0% | $410.96 |
| Phase 5: Perf Slimming, Test Purge, Billing Emails & Pilot Polish (Dec 18 - Dec 21) | 922 | 177,595,536 | 3.0% | $48.13 |

### By functional domain (session-level attribution) `[Derived]`

| Functional domain | Session slices | Total tokens | % tokens | API equiv (USD) |
|---|---:|---:|---:|---:|
| General V2 Implementation (Worktree Sessions) | 328 | 5,289,195,730 | 88.5% | $1,521.57 |
| Architecture, Planning & Master Orchestration | 2 | 635,644,306 | 10.6% | $232.49 |
| QA Harness, Verification & Test Hygiene | 5 | 21,814,941 | 0.4% | $8.54 |
| Performance & Convex Query Optimization | 1 | 14,710,491 | 0.2% | $6.75 |
| UI/UX Design & First Bell Frontend | 1 | 9,225,152 | 0.2% | $4.98 |
| Academics, Portal, Teacher & Governance | 2 | 5,474,190 | 0.1% | $2.62 |
| Local Code Review & Security Audits | 2 | 1,224,475 | 0.0% | $1.20 |

*Note: Standalone review-only sessions represent 3.7% of tokens; adding inline review rounds inside multi-purpose implementation threads (~1.8%) brings total review/audit compute to ~5.5%–6.0%.*

## 4. Avoidable token consumption estimate `[Derived + Estimated]`

| Avoidable waste category | Basis | Estimated tokens | Estimated API USD | % of V2 total |
|---|---|---:|---:|---:|
| 1. Non-completed runs (88 failed, 20 intr, 13 canc, 7 rolled back; 50–85% unrecoverable) | Derived | 235M – 399M (mid 330M) | $73 – $124 (mid $100) | 4.1% – 6.9% |
| 2. Multi-round R2–R5 re-reviews & avoidable fix/review-debt loops (65–100% avoidable) | Derived | 172M – 265M (mid 218M) | $47 – $72 (mid $60) | 2.6% – 4.0% |
| 3. Brittle/redundant agent test churn & pruning (#258, #324, #385) | Derived | 147M – 207M (mid 177M) | $42 – $60 (mid $51) | 2.3% – 3.4% |
| 4. Context handoffs (49), compactions (32) & quota failovers | Estimated | 81M – 122M (mid 101M) | $30 – $55 (mid $42) | 1.7% – 3.1% |
| 5. Residual in-thread rework (13.3% app-source rewrite) & 1,571 failed bash cmds | Estimated | 240M – 480M (mid 360M) | $72 – $143 (mid $107) | 4.0% – 8.0% |
| **TOTAL AVOIDABLE TOKEN WASTE** | **Estimated** | **875M – 1,473M (mid 1.19B)** | **$264 – $454 (mid $360)** | **14.8% – 25.4% (mid ~20.2%)** |
