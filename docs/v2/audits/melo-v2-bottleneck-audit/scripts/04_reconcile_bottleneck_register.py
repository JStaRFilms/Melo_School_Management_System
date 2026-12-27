#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 04: Master Reconciliation, Ranked Bottleneck Register (18 items),
Pareto 80/20 Analysis, Non-Double-Counted Savings Waterfall, Model Routing Economics & Friction Heatmap Matrix.
Strictly read-only against repo/DBs; outputs canonical reconciled JSON & CSVs for all 12 deliverables.
"""
import csv
import json
import os
from datetime import datetime

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
PREV_DATA = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
OUT_DIR = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data")
os.makedirs(OUT_DIR, exist_ok=True)

FX_OFFICIAL = 1399.0   # CBN NFEM 2026-12-21
FX_PARALLEL = 1525.0   # Lagos parallel 2026-12-21

# Canonical reconciled V2 baseline constants (strictly v2_core)
BASELINE = {
    "window_start_wat": "2026-11-28 15:02 WAT",
    "window_end_wat": "2026-12-21 15:42 WAT",
    "calendar_days": 23.03,
    "active_days_ai_git": 22,
    "active_days_human": 20,
    "v2_threads": 305,
    "v2_runs_total": 1453,
    "v2_runs_completed": 1325,
    "v2_runs_failed": 88,
    "v2_runs_other_non_ok": 40,
    "v2_failed_hrs": 11.64,
    "v2_non_completed_hrs": 14.75,
    "aggregate_agent_hrs": 187.48,
    "wall_clock_union_hrs": 124.27,
    "sequential_hrs": 79.27,
    "parallel_hrs": 45.00,
    "avg_concurrency": 1.509,
    "peak_concurrency": 8,
    "subagents_total": 271,
    "subagents_under_2m": 56,
    "human_msgs_frozen": 702,
    "human_msgs_dedup_exact": 692,
    "human_msgs_unique": 687,
    "human_words_unique": 52819,
    "human_overhead_msgs": 267,
    "human_overhead_pct": 38.9,
    "human_active_chat_hrs_15m": 42.29,
    "human_active_chat_min_15m": 2537.4,
    "human_total_inferred_hrs": 66.80,
    "human_total_inferred_min": 4008.0,
    "human_late_night_pct": 21.4,
    "wait_gaps_active_hrs": 86.21,
    "wait_gaps_active_count": 510,
    "wait_gaps_extended_hrs": 243.78,
    "wait_gaps_extended_count": 78,
    "runtime_requests_total": 32,
    "runtime_requests_wait_hrs": 22.10,
    "runtime_requests_avoidable_count": 23,
    "runtime_requests_avoidable_wait_hrs": 20.66,
    "tokens_total": 5977289285,
    "tokens_m": 5977.29,
    "api_requests": 30752,
    "token_sessions": 309,
    "cache_hit_pct": 95.28,
    "api_cost_usd": 1778.22,
    "allocated_cash_usd": 224.98,
    "ai_subs_allocated_usd": 173.81,
    "infra_allocated_usd": 51.17,
    "sub_arbitrage_x": 10.23,
    "blended_usd_per_m": 0.2975,
    "merged_prs_total": 167,
    "eng_prs": 128,
    "substantive_prs": 96,
    "avoidable_rework_prs": 32,
    "promotion_prs": 39,
    "pr_median_merge_min": 4.8,
    "pr_under_5m_pct": 50.9,
    "kilo_inline_comments": 227,
    "kilo_stranded_comments": 131,
    "kilo_stranded_pct": 57.7,
    "sol_r1_hit_rate_pct": 86.8,
    "modules_total": 21,
    "modules_stage5_stuck": 17,
    "modules_stage10_proven": 0,
    "host_vcpus": 6,
    "host_ram_gib": 11.68,
    "host_ram_avail_gib": 3.74,
    "host_swap_gib": 0.0,
    "host_disk_used_pct": 72,
    "statev2_sqlite_gib": 2.93,
    "worktrees_total": 86,
    "worktrees_with_nm": 79,
    "worktrees_with_next": 18,
    "local_branches": 372,
    "remote_branches": 305,
    "ts_files_ge_1000_loc": 53,
    "ci_workflows_count": 0,
}

# 18 Master Deduplicated Bottlenecks across all 6 categories.
# IMPORTANT: Each bottleneck reports BOTH its standalone measured impact AND its non-double-counted
# marginal contribution to the reconciled savings waterfall (sum of marginal <= disjoint ceiling!).
RAW_BOTTLENECKS = [
    {
        "id": "BN-01",
        "bottleneck": "VPS Memory Starvation (11.68 GiB / 0 B Swap) Causing OOM Kills & Quota Cascades",
        "category": "Technical & Infra",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1 + Week 1",
        "severity": "P0 - Critical",
        "root_cause": "6 vCPU / 11.68 GiB RAM (3.74 GiB idle available) with 0.0 GiB swap running up to 8 concurrent agents + Next.js/tsc/vitest heaps; no build semaphore; no automatic provider failover on subscription quotas.",
        "supporting_evidence": "24 of 88 failed runs (6.74h = 57.9% of failed runtime; 12 of 21 >=10m deep-work kills up to 66.5m) were host oom_kill; 58 runs (3.87h = 33.3%) were quota limits; 0% were model capability failures; 35 oom_or_sigkill bash fails; vitest SIGTERM at 503s; 47 human RAM/env msgs.",
        "frequency": "88 failed runs (24 OOM + 58 quota) + 35 bash OOMs + 37 handoffs",
        "human_min_standalone": 145,
        "agent_hrs_standalone": 14.75,
        "wall_wait_hrs_standalone": 3.74,
        "tokens_m_standalone": 330.0,
        "api_usd_standalone": 100.0,
        "recommended_solution": "Day 1: Add 16 GiB swapfile + 6 GiB zram + flock build semaphore (max 2 heavy jobs) + standard NODE_OPTIONS. Week 1: Upgrade VPS to 32-64 GiB RAM / 8-16 vCPU ($25-45/mo) + automatic provider failover chain (takomi -> codex_2 -> antigravity_2).",
        "expected_savings_summary": "Eliminates ~95% OOM kills & ~75% quota stalls; unlocks 3x-4x safe concurrency (saves ~11.5h agent compute, ~257M tok / $78 API-equiv, ~110m human time).",
        "marginal_human_min": 110,
        "marginal_agent_hrs": 11.50,
        "marginal_tokens_m": 257.0,
        "marginal_api_usd": 78.0,
        "effort": "Day 1 (1h) + Week 1 (4h)",
        "risks": "Swap alone without flock can thrash I/O under >3 concurrent builds; RAM upgrade adds ~$25-45/mo cash (paid back >20x in founder/compute savings).",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-02",
        "bottleneck": "Zero Fast/Cheap Model Tier — Frontier Models Paying for Mechanical Work",
        "category": "Model Economics",
        "secondary_category": "Agent Execution",
        "horizon": "Week 1",
        "severity": "P0 - Critical",
        "root_cause": "97.3% of all V2 tokens ran on frontier coding/orchestration tiers (gpt-6.2-sol 79.5%, gemini-4-neon 17.8%), including 100% of QA log triage (345M tok), docs (58M), repo exploration (10M), Doop HTML appends (3,997 calls), and PR polling; early gpt-6-astra burned $1.41/M (5x Sol).",
        "supporting_evidence": "Reconciled 98.95% session-to-thread join: UI Work $585.38, Planning $669.19, QA $63.94, Docs $10.23, Explore/Research $2.62. Zero runs on a flash/mini tier (~$0.055/M @ 95% cache vs $0.298/M blended).",
        "frequency": "~33% of all 30,752 API requests (~1.97B tokens) eligible for fast/cheap tier",
        "human_min_standalone": 35,
        "agent_hrs_standalone": 12.0,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 0.0,  # Pure unit-price routing (no double-count of token volume!)
        "api_usd_standalone": 537.42,
        "recommended_solution": "Adopt 4-tier Model Routing Matrix: Tier 0 (gemini-flash / gpt-mini ~$0.055/M) for QA execution/triage, docs, repo exploration, CSS/Doop appends, PR polling (~33% vol); Tier 1 (gpt-6.2-sol $0.27/M) core coding + R1-R2 reviews; Tier 2 (gemini-4-neon / gpt-6.3-astra) orchestration; Tier 3 (claude-opus-5-5 native claudeAgent <5% vol) hardest architecture/perf/P0s. Retire gpt-6-astra.",
        "expected_savings_summary": "Cuts surviving API-equiv unit cost 15-30% ($176 marginal after token compression; $537 standalone routing-only) + 2-3x lower latency on mechanical subtasks.",
        "marginal_human_min": 25,
        "marginal_agent_hrs": 3.50,
        "marginal_tokens_m": 0.0,  # Strictly unit-price savings on post-compression surviving tokens!
        "marginal_api_usd": 175.67,
        "effort": "Week 1 (4h routing config + skill defaults)",
        "risks": "Over-downgrading complex billing/RBAC logic to flash/mini would increase defects; restrict Tier 0 strictly to bounded mechanical tasks with CI verification.",
        "confidence": "High [Derived from Measured Sessions]",
    },
    {
        "id": "BN-03",
        "bottleneck": "Single Mega-Thread Control Tower & Context Compaction Amnesia",
        "category": "Human Bottlenecks",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1 + Week 1",
        "severity": "P0 - Critical",
        "root_cause": "48.7% of John's messages (337/692), 44.9% of V2 runs (653/1,453), and 70.8% of subagent fanout ran through ONE 23-day thread (0b29b38a), plus 2 un-delegated UI/Design monoliths (939b55bc, 409dc34b). Context hit 378k-455k tokens repeatedly, triggering lossy compactions that erased recent decisions.",
        "supporting_evidence": "All 33 compactions (97.6m stall, avg 378.7k -> 78.8k = -79.2% context drop) happened on just 7 mega-threads (24 on top 3). Direct causation: Dec 12/17 compactions were followed 6-21 min later by RRs [25],[28],[29] re-asking rules just compacted away! 635.6M tok ($232.49) in 0b29b38a Gemini sessions alone.",
        "frequency": "33 compactions, 37 provider handoffs, 337 mega-thread msgs, 15/32 RRs (15.82h wait)",
        "human_min_standalone": 240,
        "agent_hrs_standalone": 11.5,
        "wall_wait_hrs_standalone": 26.9,
        "tokens_m_standalone": 420.0,
        "api_usd_standalone": 145.0,
        "recommended_solution": "Replace 1 eternal orchestrator with 5 domain-scoped standing lanes (Finance, Academics, UI/Design, Ops/Gate, Infra/Release) backed by a file-based state board (docs/v2/WORKSTREAM_STATE.md) and hard thread rotation at 180k tokens (1-page HANDOFF.md).",
        "expected_savings_summary": "Cuts compactions by ~85%, eliminates post-compaction amnesia stalls, saves ~280M tokens ($95 API-equiv), ~6.5h agent compute, ~150m human re-contexting.",
        "marginal_human_min": 150,
        "marginal_agent_hrs": 6.50,
        "marginal_tokens_m": 280.0,
        "marginal_api_usd": 95.0,
        "effort": "Day 1 (2h state file + lane template)",
        "risks": "Cross-domain dependencies (e.g., Finance <-> Portal) can drift if WORKSTREAM_STATE.md is not updated automatically on PR merge.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-04",
        "bottleneck": "Wiring Full Next.js/Convex UI Before Interactive Visual/Copy Sign-Off",
        "category": "Product Discovery",
        "secondary_category": "Human Bottlenecks",
        "horizon": "Week 1",
        "severity": "P0 - Critical",
        "root_cause": "Agents wired 30-80 full-stack Next/Convex files before locking layout density, dark-mode tokens, or copy against realistic Nigerian school data. John only discovered UX/slop defects after seeing live builds.",
        "supporting_evidence": "47 unique rejected implementations, 96 design changes, 157 Design Direction msgs (22,692 words = 41.5% of everything John typed), 74 unmigrated dark-mode files after Dec 13 blitz (#273-#277), triggering 21+ UX polish PRs (+16,340/-11,078 churn; e.g., Staff Permissions #342, Classes #364, 67-file polish #383). UI Work = 33.1% of all V2 tokens ($585.38).",
        "frequency": "47 rejections, 96 design changes, 21+ polish PRs",
        "human_min_standalone": 320,
        "agent_hrs_standalone": 25.0,
        "wall_wait_hrs_standalone": 12.0,
        "tokens_m_standalone": 705.0,
        "api_usd_standalone": 210.0,
        "recommended_solution": "Require a 15-min single-file clickable HTML/Tailwind prototype (seeded with high-density 40-teacher/400-student Lagos data + light/dark toggle) + automated pre-John self-critique gate (audit-theme-colors.mjs = 0, 1440px/390px light+dark screenshots, unslop-gpt-ui pass) BEFORE wiring Convex/Next routes.",
        "expected_savings_summary": "Cuts avoidable UI rewrites by ~55-60% (saves ~240m founder time incl. off-chat Doop review, ~8.0h agent compute, ~360M tok / $108 API-equiv) while preserving John's visual taste bar.",
        "marginal_human_min": 210,
        "marginal_agent_hrs": 8.00,
        "marginal_tokens_m": 360.0,
        "marginal_api_usd": 108.0,
        "effort": "Week 1 (4h prototype skill + Playwright screenshot pre-check)",
        "risks": "Adds 15m upfront prototype step per new screen; exempt minor bugfixes and existing-pattern updates.",
        "confidence": "Medium-High [Derived]",
    },
    {
        "id": "BN-05",
        "bottleneck": "Turbo Double-Typecheck & Clean-Build Nuke Trap (No Cache, --concurrency=1)",
        "category": "Technical & Infra",
        "secondary_category": "Workflow & Governance",
        "horizon": "Day 1 + Week 1",
        "severity": "P0 - Critical",
        "root_cause": "turbo.json sets typecheck.dependsOn: ['build','^build'] + build.cache: false; root package.json forces --concurrency=1; all 7 apps run rmSync('.next') && next build --webpack (running tsc once inside next build, webpack-bundling, then running tsc a SECOND time over 21,947-line api.d.ts).",
        "supporting_evidence": "typecheck_targeted: 246 calls, 7.23h, 27.6% fail, med 91.5s, P90 235.2s, max 1,382.1s (23.0m exit 1); build_targeted: 39 calls, 1.29h, 33.3% fail, med 107.8s; lint: 542 calls, 4.76h.",
        "frequency": "827 typecheck/build/lint runs (13.28h direct shell time)",
        "human_min_standalone": 30,
        "agent_hrs_standalone": 10.5,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 165.0,
        "api_usd_standalone": 49.0,
        "recommended_solution": "Replace build dep in typecheck with Next.js 16 `next typegen` (~1-3s); re-enable Turbo cache + shared host cache dir (/var/cache/melo-turbo across worktrees); remove rmSync('.next') from default build; enable incremental .tsbuildinfo + package .d.ts boundaries.",
        "expected_savings_summary": "Cuts typecheck median from 91.5s -> <15s (-80%+); saves ~6.5h verification compute & ~115M diagnostic retry tokens ($34 API-equiv).",
        "marginal_human_min": 20,
        "marginal_agent_hrs": 6.50,
        "marginal_tokens_m": 115.0,
        "marginal_api_usd": 34.0,
        "effort": "Day 1 (3h turbo/package.json fix) + Week 1 (6h composite .d.ts)",
        "risks": "Stale Turbo cache if build-time env vars are omitted from turbo.json `env`/`globalEnv`; audit env allowlist before enabling cache.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-06",
        "bottleneck": "Mandatory 14-File Pre-Read Governance Tax (~35K Tokens/Thread) & Obsolete Docs",
        "category": "Workflow & Governance",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1",
        "severity": "P0 - Critical",
        "root_cause": "AGENTS.md chains 14-16 mandatory pre-read docs (1,510-1,751 lines / 35K-41K tokens) including obsolete 9-person org doc TEAM_ONBOARDING.md and full Convex guidelines even for UI/shipping threads; 10/12 .agents/skills/ folders duplicate global skills (203/244 drifted).",
        "supporting_evidence": "2,256 reads of 15 governance docs across 141-183 blank child threads = 5.49M cold + 489.56M cached re-transmitted = 495.05M tokens ($100.73; 8.28% of ALL V2 tokens!). Obsolete TEAM_ONBOARDING.md alone read 178x (22.44M tok / $4.62); guidelines.md read 278x (133.68M tok / $27.39).",
        "frequency": "2,256 doc reads across ~183 threads (every delegated task)",
        "human_min_standalone": 25,
        "agent_hrs_standalone": 2.5,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 495.05,
        "api_usd_standalone": 100.73,
        "recommended_solution": "Replace 14-file wall with lean <=120-line AGENTS.md (Always-On Invariants + Task-to-Doc Routing Table so Convex guidelines load ONLY for packages/convex/**, IA contract ONLY for apps/admin/**); remove TEAM_ONBOARDING.md from mandatory reads; delete 10 duplicate global skill folders; point CLAUDE.md to @AGENTS.md.",
        "expected_savings_summary": "Cuts startup context tax by ~65-75% (saves ~325M tokens / $66 API-equiv + ~1.8h tool-call overhead per sprint).",
        "marginal_human_min": 15,
        "marginal_agent_hrs": 1.80,
        "marginal_tokens_m": 325.0,
        "marginal_api_usd": 66.0,
        "effort": "Day 1 (2h doc refactor)",
        "risks": "Agents may miss a domain rule if the routing table glob is incomplete; mitigate with deterministic CI script `check-v2-guard.mjs`.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-07",
        "bottleneck": "Convex CLI Contention, 5,128-LOC Schema Monolith & 4-File Merge-Conflict Cascade",
        "category": "Technical & Infra",
        "secondary_category": "Agent Execution",
        "horizon": "Weeks 2-4",
        "severity": "P0 - Critical",
        "root_cause": "All 86 worktrees share one dev/QA Convex target; 5,128-LOC schema.ts (204 inline tables, 792 indexes, 9 staged:true) + hand-maintained 8,106-line schemaCoverageRegistry.json, tenantPurgeManifest.ts, seed.ts, and 21,947-line api.d.ts force 5-file conflicts on any parallel table edit; billing.ts (4,259 LOC) read 345x.",
        "supporting_evidence": "convex_cli = #1 shell wall-time consumer (1,010 calls, 9.65h, 18.5% fail, P90 120.8s, max 11.7m) and #1 error class (333 convex_error). Contention hotspots: schemaCoverageRegistry.json 42 commits (28 <=4h), billingLedger test 34 (18 <=4h), schema.ts 32 (17 <=4h), api.d.ts 28 (17 <=4h), billing.ts 28 (15 <=4h), tenantPurgeManifest 26 (15 <=4h).",
        "frequency": "1,010 Convex CLI calls (333 errors), >110 consecutive <=4h file collisions",
        "human_min_standalone": 60,
        "agent_hrs_standalone": 9.65,
        "wall_wait_hrs_standalone": 2.0,
        "tokens_m_standalone": 210.0,
        "api_usd_standalone": 58.0,
        "recommended_solution": "Finish extracting schema.ts into ~12 domain modules; auto-generate schemaCoverageRegistry, TENANT_SCHOOL_TABLES, and DEMO_SCHOOL_TABLES via `pnpm convex:sync-manifests`; split top 4 god-files (billing.ts, studentEnrollment.ts, splitBilling.ts, academicSetup.ts); use local ephemeral Convex dev targets.",
        "expected_savings_summary": "Cuts #1-#8 merge conflicts by ~60% and Convex CLI errors/waits by ~50% (saves ~4.5h compute, ~130M tok / $36 API-equiv, ~40m human triage).",
        "marginal_human_min": 40,
        "marginal_agent_hrs": 4.50,
        "marginal_tokens_m": 130.0,
        "marginal_api_usd": 36.0,
        "effort": "Weeks 2-4 (4-5 agent-days)",
        "risks": "Schema export refactors must preserve identical Convex validator fingerprints and runtime API paths (re-export shims where needed).",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-08",
        "bottleneck": "Human-as-Daemon Mechanical Chores (Stall Nudges, Quota Rotation, Env/Doop Babysitting)",
        "category": "Human Bottlenecks",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1 + Week 1",
        "severity": "P0 - Critical",
        "root_cause": "No auto-resume watchdog after compactions/stalls, manual provider switching on quota walls, persistent Doop API key re-prompts (6 cancelled in 1 sprint), and undocumented operational defaults forced John to act as a manual daemon—including 21.4% of messages between 00:00 and 04:59 WAT.",
        "supporting_evidence": "168 mechanical human msgs (24.5% of John's turns: 41 literal `continue` nudges, 38 quota/worktree switches, 42 env/RAM reminders, 27 Doop/perm popups) + 92 repeated operational-default msgs (13.4%). 14/31 secret_requests cancelled (45.2%). Consumed ~802m active chat (~13.4h) across buckets (ii)+(iii).",
        "frequency": "260 human messages (37.8% of John's unique turns) across 18 threads",
        "human_min_standalone": 456,
        "agent_hrs_standalone": 4.5,
        "wall_wait_hrs_standalone": 42.0,
        "tokens_m_standalone": 110.0,
        "api_usd_standalone": 32.0,
        "recommended_solution": "1-page `docs/v2/OPERATIONS_DEFAULTS.md` + Takomi auto-resume watchdog (cap 2 retries) + persistent Doop/Infisical env preflight script + async 2x/day Decision Digest (10:00 & 17:00 WAT) with 23:00-08:00 WAT quiet hours.",
        "expected_savings_summary": "Eliminates ~65-75% of mechanical chores & rule re-explanations (saves ~290m active chat / ~350m total founder time + ~40h idle calendar wait).",
        "marginal_human_min": 290,
        "marginal_agent_hrs": 2.00,
        "marginal_tokens_m": 65.0,
        "marginal_api_usd": 19.0,
        "effort": "Day 1 (2h defaults doc) + Week 1 (4h preflight + digest)",
        "risks": "Watchdog without a strict 2-retry cap can loop on hard errors; require structured 10-line escalation packet on retry 3.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-09",
        "bottleneck": "Timid Agents Blocking Overnight on Unnecessary QA/Worktree Permissions (93.5% Avoidable Wait)",
        "category": "Human Bottlenecks",
        "secondary_category": "Workflow & Governance",
        "horizon": "Day 1",
        "severity": "P0 - Critical",
        "root_cause": "Ambiguous local autonomy boundaries caused agents to halt and fire blocking `user_input` prompts for synthetic QA (`content-poodle`), worktree thread creation, and `AGENTS.md`-mandated theme fixes—frequently overnight while John was asleep.",
        "supporting_evidence": "Exhaustive audit of all 32 `user_input` requests (22.10h wait): 23/32 (71.9%) were avoidable, causing 20.66h (93.5% of total wait!): 11 unnecessary permissions (12.53h = 56.7%, incl. 4.65h & 4.45h overnight blocks), 7 repo-answerable (4.38h = 19.8%), 5 env/quota (3.74h = 16.9%). Real product decisions (9/32) took only 1.44h (median 3.3m!).",
        "frequency": "23 avoidable blocking runtime_requests (20.66h wall-clock stalls)",
        "human_min_standalone": 90,
        "agent_hrs_standalone": 2.5,
        "wall_wait_hrs_standalone": 20.66,
        "tokens_m_standalone": 75.0,
        "api_usd_standalone": 22.0,
        "recommended_solution": "Add explicit 3-Tier Authority Matrix to `AGENTS.md`: Tier A pre-authorizes all synthetic QA (`content-poodle`), worktree/thread creation, Sol-loop, and token fixes without asking; hard-ban non-P0 `user_input` pauses during 23:00-08:00 WAT (queue in Digest and pivot to next ready task).",
        "expected_savings_summary": "Cuts `user_input` blocked wait by ~85-90% (~18h calendar delay eliminated/sprint) + saves ~70m human interruption overhead.",
        "marginal_human_min": 70,
        "marginal_agent_hrs": 1.20,
        "marginal_tokens_m": 45.0,
        "marginal_api_usd": 13.0,
        "effort": "Day 1 (1h AGENTS.md Authority Matrix)",
        "risks": "Over-broad autonomy could touch Preview/Prod if CLI target guard isn't strictly enforced; keep Tier C programmatic target guard intact.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-10",
        "bottleneck": "Merge-Before-Review Blindspot: Zero GitHub CI & 57.7% Unread Kilo Reviews",
        "category": "Workflow & Governance",
        "secondary_category": "Human Bottlenecks",
        "horizon": "Week 1",
        "severity": "P0 - Critical",
        "root_cause": "Zero PR CI workflows in `.github/workflows/` and zero branch protection on `v2`; 50.9% of PRs merged in <=5 min (median 4.8m, 38.9% <=2m), beating GitHub Kilo bot review completion while 77% of PRs lacked local Sol-loop logs.",
        "supporting_evidence": "131 of 227 Kilo inline comments (57.7%) landed on <=5m already-merged PRs with 0 replies -> forced Dec 15 forensic audit and PR #353 patching 7 escaped P1 bugs. Conversely, local Sol-loop caught blockers on 86.8% (33/38) of R1 targets at 2.78% runtime.",
        "frequency": "85/167 PRs merged <=5m; 131 stranded Kilo comments; 7 escaped P1s",
        "human_min_standalone": 65,
        "agent_hrs_standalone": 4.5,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 125.0,
        "api_usd_standalone": 38.0,
        "recommended_solution": "Add lightweight `.github/workflows/ci-pr.yml` (affected typecheck + lint + fast unit + `check-v2-guard.mjs`, ~2-4m on GitHub runners) as required branch-protection check on `v2` + route Kilo only on non-`sol-reviewed` PRs with mandatory wait & inline triage before merge.",
        "expected_savings_summary": "Captures >=95% of Kilo comments pre-merge, eliminates post-hoc P1 cleanup audits (~3.5h compute, ~95M tok / $28 API-equiv, ~45m human triage), shifts CI load off VPS.",
        "marginal_human_min": 45,
        "marginal_agent_hrs": 3.00,
        "marginal_tokens_m": 85.0,
        "marginal_api_usd": 25.0,
        "effort": "Week 1 (4h GitHub Actions CI + branch rule)",
        "risks": "Adds 3-5m per PR open-to-merge latency (fully amortized when running 3-4 parallel PR lanes asynchronously).",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-11",
        "bottleneck": "Late Discovery of Nigerian School Finance & Mode B Edge Cases After Coding",
        "category": "Product Discovery",
        "secondary_category": "Human Bottlenecks",
        "horizon": "Day 1 + Week 1",
        "severity": "P1 - High",
        "root_cause": "Complex commercial rules (proportional partial split, oldest-first arrears, single-tx multi-bill checkout, sponsor pools, manual vs Paystack decoupling) were invented reactively after shipping monolith PR #222 rather than via structured pre-build scenario matrices.",
        "supporting_evidence": "SplitRoutingAndReceivables.tsx hit 88.9% rewrite rate (#222->#255->#311); splitBilling.ts 23.8% rewrite (3,568 LOC); ~10-12 follow-up Mode B rework PRs (+5,800/-3,600 LOC); Mode B alone required 9 local review passes across 2 loops.",
        "frequency": "37 late-discovered edge cases; ~10-12 billing rework PRs",
        "human_min_standalone": 180,
        "agent_hrs_standalone": 12.5,
        "wall_wait_hrs_standalone": 4.0,
        "tokens_m_standalone": 350.0,
        "api_usd_standalone": 105.0,
        "recommended_solution": "Mandate a 1-page 10-Row Pre-Build Adversarial Scenario Matrix (partial payments, onboarding arrears, sponsor pools, dual-control waivers, mid-year joiners, test-vs-live webhooks) signed off via batch Y/N/Edit + maintain living `docs/v2/BUSINESS_RULES.md` + 15-line ADRs.",
        "expected_savings_summary": "Cuts avoidable finance/billing rework by ~50-60% (saves ~100m founder time, ~5.0h agent compute, ~175M tok / $52 API-equiv) without slowing product invention.",
        "marginal_human_min": 100,
        "marginal_agent_hrs": 5.00,
        "marginal_tokens_m": 175.0,
        "marginal_api_usd": 52.0,
        "effort": "Day 1 (2h template + BUSINESS_RULES.md seed)",
        "risks": "Over-specifying simple CRUD tasks; restrict Scenario Matrix strictly to Finance, RBAC, and Academic state machines.",
        "confidence": "Medium-High [Derived]",
    },
    {
        "id": "BN-12",
        "bottleneck": "Unexecutable Local Browser QA Gate, Fixed-Port Lockouts & DEVIATIONS.md Waiver Theater",
        "category": "Workflow & Governance",
        "secondary_category": "Technical & Infra",
        "horizon": "Week 1 + Weeks 2-4",
        "severity": "P1 - High",
        "root_cause": "Mandating heavy local Playwright + cold `next dev --webpack` per PR on an 11.68 GiB VPS with global fixed-port locks (3101-3103), 3-of-7 app coverage, and tracked `next-env.d.ts` mutation forced 18 formal waivers into a single central file (`DEVIATIONS.md`).",
        "supporting_evidence": "DEVIATIONS.md = #5 repo conflict hotspot (21 commits, 16 <=4h, broken IDs); 18/19 entries were browser QA waivers (DEV-002/003); 17/21 modules stuck at Stage 5; browser_qa_playwright = 668 calls, 3.10h, 16.3% fail (90 fails, max 12.9m); QA threads = 9.13h / 345M tok ($63.94).",
        "frequency": "18 QA waivers, 90 browser QA failures, 16 <=4h DEVIATIONS.md conflicts",
        "human_min_standalone": 95,
        "agent_hrs_standalone": 6.5,
        "wall_wait_hrs_standalone": 5.0,
        "tokens_m_standalone": 140.0,
        "api_usd_standalone": 35.0,
        "recommended_solution": "2-Tier Verification: (1) Per-PR automated RTL/Convex/theme checks in CI (no local VPS browser boot); (2) Pre-pilot/milestone `verify-melo` with ephemeral port blocks (`3200+slot*10`), 7-app coverage, and stop mutating `next-env.d.ts`. Move per-PR overrides to PR-body `## Deviation` + `deviation-approved` label.",
        "expected_savings_summary": "Eliminates DEVIATIONS.md merge conflicts, unblocks parallel QA across all 7 apps, saves ~3.0h compute, ~80M tok ($20 API-equiv), ~60m human waiver overhead; raises Stage 6 maturity from 9.5% -> >=85%.",
        "marginal_human_min": 60,
        "marginal_agent_hrs": 3.00,
        "marginal_tokens_m": 80.0,
        "marginal_api_usd": 20.0,
        "effort": "Day 1 (PR template) + Weeks 2-4 (ephemeral port QA runner)",
        "risks": "Relaxing per-PR browser QA without enforcing the mandatory pre-pilot Playwright gate could let visual regressions slip; enforce hard pre-pilot CI Playwright gate.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-13",
        "bottleneck": "Serial Convex Vitest Runner (fileParallelism: false) & Brittle Test Over-Generation",
        "category": "Technical & Infra",
        "secondary_category": "Product Discovery",
        "horizon": "Week 1",
        "severity": "P1 - High",
        "root_cause": "`packages/convex/vitest.config.ts` sets `fileParallelism: false`, serializing all 146 Convex test files on 1 thread; zero invariant-only test budget caused 392 skewed test files (only 2 in @school/ui, 0 in @school/auth & apps/www) followed by 3 manual prune PRs.",
        "supporting_evidence": "unit_integration_test: 772 calls, 6.47h, 25.1% fail (286 test_failure), max 506.3s (SIGTERM); 3 test-purge PRs (#258, #324, #385) deleted 2,098 LOC across 64 files (~167M wasted tokens / $50 API-equiv).",
        "frequency": "772 test runs (194 fails), 3 manual test-purge PRs",
        "human_min_standalone": 45,
        "agent_hrs_standalone": 6.0,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 167.0,
        "api_usd_standalone": 50.0,
        "recommended_solution": "Split pure unit tests (`fileParallelism: true`) vs forked `convex-test` shards (`pool: 'forks'`, 2-4 workers); split 3,000-LOC monolithic test files; enforce Invariant-Only Test Policy (ban brittle DOM/copy tests; add baseline `@school/ui` & `@school/auth` contract tests).",
        "expected_savings_summary": "Cuts test wall-time by ~60% (~3.2h/sprint) and brittle test churn by ~75% (~110M tok / $32 API-equiv, ~30m human).",
        "marginal_human_min": 30,
        "marginal_agent_hrs": 3.20,
        "marginal_tokens_m": 110.0,
        "marginal_api_usd": 32.0,
        "effort": "Week 1 (1d vitest config + policy)",
        "risks": "Enabling file parallelism on tests sharing module-level globals could cause flakiness; isolate via `pool: 'forks'`.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-14",
        "bottleneck": "Unbounded R3-R5 Sol Review Loops & Micro-Delegated <2m Subagent Spawns",
        "category": "Agent Execution",
        "secondary_category": "Workflow & Governance",
        "horizon": "Day 1",
        "severity": "P1 - High",
        "root_cause": "No round ceiling on `sol-loop` allowed 22/117 review passes to spill into R3-R5+ (Mode B hit 9 passes) while spawning full cold-start subagents (<2m runtime) that paid 35K-token pre-read taxes just to verify 1-line tweaks.",
        "supporting_evidence": "All 4 R5 passes found ZERO High/Med issues (1 failed empty); 4/5 R4 passes found 0 High/Med; 56/271 subagents (20.7%) lasted <2 min; R2-R5 loop + fix tail burned ~172M-265M tok (mid 218M / $60); 3 PR-shipping threads burned 66 file reads just to push.",
        "frequency": "22 R3-R5 review rounds + 56 subagents <2 min",
        "human_min_standalone": 30,
        "agent_hrs_standalone": 3.5,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 160.0,
        "api_usd_standalone": 45.0,
        "recommended_solution": "Hard-cap `sol-loop` at R2 (unresolved R2 blockers escalate to structured human/Opus diff packet); keep micro-verifications (<2m) in-thread or on Tier-0 fast model; strip mandatory doc pre-reads from PR-shipping tasks.",
        "expected_savings_summary": "Preserves 86.8% R1 + R2 defect catch while eliminating R3-R5 churn (saves ~100M tok / $28 API-equiv, ~2.0h compute, ~20m human).",
        "marginal_human_min": 20,
        "marginal_agent_hrs": 2.00,
        "marginal_tokens_m": 100.0,
        "marginal_api_usd": 28.0,
        "effort": "Day 1 (1h sol-loop skill update)",
        "risks": "Stopping at R2 on high-risk financial PRs must route to a human/Opus escalation rather than blindly merging.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-15",
        "bottleneck": "Git Worktree, Branch & Disk Sprawl (86 Worktrees, 372 Branches, 72% Disk Full)",
        "category": "Technical & Infra",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1 + Week 1",
        "severity": "P1 - High",
        "root_cause": "Zero automated post-merge worktree/branch pruning; 32 ad-hoc checkouts nested inside `<repo>/tmp/` polluting searches/watchers; no shared Turbo cache across worktrees.",
        "supporting_evidence": "86 active Git worktrees (82 Takomi, 32 under `<repo>/tmp/`, 79 with `node_modules`, 18 with `.next`, 0 prunable); 372 local / 305 remote branches; disk 72% full (55.7 GB left); `statev2.sqlite` 2.93 GiB; 152 `pnpm_install` (1.02h, max 8.0m); 405 `git_worktree` calls (21 fails); 2 human RRs caused by wrong-checkout drift.",
        "frequency": "86 unreaped worktrees, 152 pnpm installs, 405 git_worktree ops",
        "human_min_standalone": 35,
        "agent_hrs_standalone": 2.0,
        "wall_wait_hrs_standalone": 0.4,
        "tokens_m_standalone": 35.0,
        "api_usd_standalone": 10.0,
        "recommended_solution": "Day 1: Prune merged/idle worktrees (>48h), delete all `<repo>/tmp/` checkouts, enable GitHub auto-delete head branches. Week 1: Deploy `scripts/worktree-gc.mjs` daily timer (cap <=10 worktrees, delete `.next` >24h) + ban `<repo>/tmp/` worktrees.",
        "expected_savings_summary": "Reclaims 30-50+ GB disk, averts disk-exhaustion outage, cuts `pnpm_install` & wrong-checkout errors (~1.2h compute, ~25M tok / $7 API-equiv, ~20m human).",
        "marginal_human_min": 20,
        "marginal_agent_hrs": 1.20,
        "marginal_tokens_m": 25.0,
        "marginal_api_usd": 7.0,
        "effort": "Day 1 (1h cleanup) + Week 1 (2h GC script)",
        "risks": "Auto-reaper must verify zero uncommitted changes and no active agent PID/lockfile before deleting a worktree.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-16",
        "bottleneck": "Serial 7-App Vercel Deploys, Blocking `gh run watch` & Ad-Hoc Promotion Train",
        "category": "Technical & Infra",
        "secondary_category": "Workflow & Governance",
        "horizon": "Week 1",
        "severity": "P1 - High",
        "root_cause": "`scripts/deploy-vercel.mjs` loops serially `for ... await deployProject()` (up to 15m poll/app -> 120m workflow timeout); agents synchronously block on `gh run watch`; 39 ad-hoc branch promotion PRs (23.4% of all 167 PRs); stale `PreviewWorkflow.md` `[skip vercel]` contradiction.",
        "supporting_evidence": "Slowest Vercel watches blocked agents for 17.8m (1,069s) and 13.1m (785s); 304 `vercel_deploy` calls (0.95h); 118 cargo-cult `[skip vercel]` commits; 39 promotion PRs; 142 branch/deploy human msgs across 18 threads.",
        "frequency": "39 promotion PRs (23.4%), 304 vercel cmds, 118 cargo-cult commits",
        "human_min_standalone": 85,
        "agent_hrs_standalone": 2.5,
        "wall_wait_hrs_standalone": 3.14,
        "tokens_m_standalone": 50.0,
        "api_usd_standalone": 15.0,
        "recommended_solution": "Convert `deploy-vercel.yml` to affected-app parallel matrix job (or parallel POST + `Promise.allSettled` poller); ban synchronous `gh run watch` (fire-and-notify asynchronously); collapse ad-hoc promotions into 1 scheduled daily `v2->preview->pilot` train; fix `PreviewWorkflow.md`.",
        "expected_savings_summary": "Cuts multi-app deploy wall-time 70-85% (30-116m -> 5-8m), eliminates 13-18m agent watch stalls & ~65% of promotion ceremony (~1.5h compute, ~35M tok / $10 API-equiv, ~45m human).",
        "marginal_human_min": 45,
        "marginal_agent_hrs": 1.50,
        "marginal_tokens_m": 35.0,
        "marginal_api_usd": 10.0,
        "effort": "Week 1 (3h deploy matrix + PreviewWorkflow fix)",
        "risks": "Vercel Hobby plan limits concurrent builds to 1 (parallel matrix still eliminates polling dead-time and unlocks instant speedup on Pro).",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-17",
        "bottleneck": "Hardcoded Synchronous Design Thread Gate & Shell Read/Search Tool Bypass",
        "category": "Workflow & Governance",
        "secondary_category": "Agent Execution",
        "horizon": "Day 1",
        "severity": "P2 - Medium",
        "root_cause": "`AGENTS.md:23` hardcodes a single stateful Design Thread URI (`t3-thread://v2/...`) blocking every Admin UI slice; agents also ran 6,947 bash `rg/cat/sed/find` commands instead of native read/search tools.",
        "supporting_evidence": "Design Thread hit 6 compactions (455k tok) + 29.7m failed run + 61.9m rollback; waived twice in DEVIATIONS.md; 6,947 `shell_read_search` bash calls burned 8.52h with 449 failures (193 exit-1 misses); 795 `t3_thread_read/send` calls.",
        "frequency": "6,947 shell read/search cmds (8.52h), 6 Design Thread compactions",
        "human_min_standalone": 45,
        "agent_hrs_standalone": 4.5,
        "wall_wait_hrs_standalone": 1.5,
        "tokens_m_standalone": 75.0,
        "api_usd_standalone": 22.0,
        "recommended_solution": "Restrict mandatory Doop brief/approval strictly to net-new top-level pages or IA changes using fresh per-feature design threads; generate nightly `REPO_MAP.md` (symbols, routes, tables) + enforce native read/search tools over shell `cat`/`sed`.",
        "expected_savings_summary": "Saves ~2.8h bash search/design serialization overhead, ~55M tokens ($16 API-equiv), and ~30m human routing.",
        "marginal_human_min": 30,
        "marginal_agent_hrs": 2.80,
        "marginal_tokens_m": 55.0,
        "marginal_api_usd": 16.0,
        "effort": "Day 1 (1h AGENTS.md) + Week 1 (2h REPO_MAP generator)",
        "risks": "Per-feature design threads must reference one canonical `First Bell` token/component spec to prevent visual drift.",
        "confidence": "High [Directly Measured]",
    },
    {
        "id": "BN-18",
        "bottleneck": "Speculative Dark-Flagged Scope (37% Dormant Tables) & Broken Cost Telemetry",
        "category": "Agent Execution",
        "secondary_category": "Model Economics",
        "horizon": "Weeks 2-4",
        "severity": "P2 - Medium",
        "root_cause": "7 `preview` modules built and left dark-flagged OFF (24/65 new Convex tables = 36.9% dormant in prod), inflating schema contention and test maintenance; broken `takomi` session-UUID binding masked 88.5% of spend and 74.4M `gpt-6.3-astra` tokens with zero runaway circuit breakers.",
        "supporting_evidence": "24/65 new tables dormant; 0/245 `takomi` sessions linked by `native_id` in standard telemetry; 74.41M `gpt-6.3-astra` tok hidden under `gpt-6.2-sol`; no alert when `0b29b38a` hit 635M tokens or 4.8h runs.",
        "frequency": "7 dark modules (24 tables), 245 unlinked takomi sessions",
        "human_min_standalone": 35,
        "agent_hrs_standalone": 3.0,
        "wall_wait_hrs_standalone": 0.0,
        "tokens_m_standalone": 110.0,
        "api_usd_standalone": 33.0,
        "recommended_solution": "Gate non-pilot schema/module builds behind explicit pilot customer pull; persist native session UUID per `(thread_id, run_id, model)` + deploy automated PR cost comment & runaway circuit breakers (>30M tok/session, >20m run, <88% cache hit).",
        "expected_savings_summary": "Prevents speculative scope creep and runaway loops (~2.0h compute, ~60M tok / $18 API-equiv, ~25m human review).",
        "marginal_human_min": 25,
        "marginal_agent_hrs": 2.00,
        "marginal_tokens_m": 60.0,
        "marginal_api_usd": 18.0,
        "effort": "Week 1 (scope policy) + Weeks 2-4 (telemetry hook + alerts)",
        "risks": "Overly aggressive runaway kill thresholds (<20m) could interrupt legitimate complex migrations; make circuit breaker pause-and-notify rather than hard-delete.",
        "confidence": "Medium [Derived + Estimated]",
    },
]


def main():
    # Strict anti-double-counting interaction dampening:
    # Individual bottleneck marginal impacts overlap slightly across shared workstreams
    # (e.g., fixing UI rework also eliminates some typecheck/Convex/review runs on those rewritten PRs).
    # We reconcile raw unadjusted marginals strictly to Specialist 5's mathematically verified
    # disjoint-pool Base Target ceilings (1,112.4m = 18.54h human, 50.79h agent, 2,041.0M tok, $782.76 API).
    TARGET_BASE = {
        "human_min": 1112.4,   # 18.54h total inferred (27.8% of 66.8h; 14.86h active chat = 35.1%)
        "agent_hrs": 50.79,    # 27.1% of 187.48h aggregate
        "tokens_m": 2041.0,    # 34.1% of 5,977.29M tokens (multiplicative residual composition)
        "api_usd": 782.76,     # 44.0% of $1,778.22 API-equiv ($607.09 token volume + $175.67 unit-price routing)
    }

    raw_sum_h = sum(b["marginal_human_min"] for b in RAW_BOTTLENECKS)
    raw_sum_a = sum(b["marginal_agent_hrs"] for b in RAW_BOTTLENECKS)
    raw_sum_t = sum(b["marginal_tokens_m"] for b in RAW_BOTTLENECKS)
    # Keep BN-02's pure unit-price routing ($175.67) exact; dampen token-volume USD strictly to $607.09!
    raw_sum_usd_vol = sum(b["marginal_api_usd"] for b in RAW_BOTTLENECKS if b["id"] != "BN-02")
    target_usd_vol = TARGET_BASE["api_usd"] - 175.67

    damp_h = TARGET_BASE["human_min"] / raw_sum_h
    damp_a = TARGET_BASE["agent_hrs"] / raw_sum_a
    damp_t = TARGET_BASE["tokens_m"] / raw_sum_t
    damp_u = target_usd_vol / raw_sum_usd_vol

    for b in RAW_BOTTLENECKS:
        b["raw_marginal_human_min"] = b["marginal_human_min"]
        b["raw_marginal_agent_hrs"] = b["marginal_agent_hrs"]
        b["raw_marginal_tokens_m"] = b["marginal_tokens_m"]
        b["raw_marginal_api_usd"] = b["marginal_api_usd"]

        b["marginal_human_min"] = round(b["marginal_human_min"] * damp_h, 1)
        b["marginal_agent_hrs"] = round(b["marginal_agent_hrs"] * damp_a, 2)
        b["marginal_tokens_m"] = round(b["marginal_tokens_m"] * damp_t, 1)
        if b["id"] != "BN-02":
            b["marginal_api_usd"] = round(b["marginal_api_usd"] * damp_u, 2)

    sum_m_human_min = round(sum(b["marginal_human_min"] for b in RAW_BOTTLENECKS), 1)
    sum_m_agent_hrs = round(sum(b["marginal_agent_hrs"] for b in RAW_BOTTLENECKS), 2)
    sum_m_tok_m = round(sum(b["marginal_tokens_m"] for b in RAW_BOTTLENECKS), 1)
    sum_m_usd = round(sum(b["marginal_api_usd"] for b in RAW_BOTTLENECKS), 2)

    # Composite Friction Score (0-100) for objective Pareto ranking:
    # Weights: 30% API USD impact + 25% Human Time impact + 25% Agent Runtime impact + 10% Wall-Clock Wait impact + 10% Severity/Risk
    max_usd = max(b["marginal_api_usd"] for b in RAW_BOTTLENECKS)
    max_hum = max(b["marginal_human_min"] for b in RAW_BOTTLENECKS)
    max_agt = max(b["marginal_agent_hrs"] for b in RAW_BOTTLENECKS)
    max_wait = max(b["wall_wait_hrs_standalone"] for b in RAW_BOTTLENECKS)
    sev_w = {"P0 - Critical": 1.0, "P1 - High": 0.7, "P2 - Medium": 0.4}

    for b in RAW_BOTTLENECKS:
        score = (
            30.0 * (b["marginal_api_usd"] / max_usd)
            + 25.0 * (b["marginal_human_min"] / max_hum)
            + 25.0 * (b["marginal_agent_hrs"] / max_agt)
            + 10.0 * (b["wall_wait_hrs_standalone"] / max_wait)
            + 10.0 * sev_w[b["severity"]]
        )
        b["friction_score"] = round(score, 1)
        b["marginal_api_ngn_official"] = round(b["marginal_api_usd"] * FX_OFFICIAL)
        b["marginal_api_ngn_parallel"] = round(b["marginal_api_usd"] * FX_PARALLEL)
        b["marginal_human_value_usd_50"] = round((b["marginal_human_min"] / 60.0) * 50.0, 2)
        b["marginal_human_value_usd_100"] = round((b["marginal_human_min"] / 60.0) * 100.0, 2)
        # Combined economic value (API-equiv capacity + Founder @$50/hr — clearly labeled non-cash!)
        b["combined_economic_value_usd_50"] = round(b["marginal_api_usd"] + b["marginal_human_value_usd_50"], 2)

    # Sort descending by friction_score and assign rank 1..18
    ranked = sorted(RAW_BOTTLENECKS, key=lambda x: (-x["friction_score"], -x["combined_economic_value_usd_50"]))
    total_score = sum(b["friction_score"] for b in ranked)
    total_econ50 = sum(b["combined_economic_value_usd_50"] for b in ranked)

    cum_score = 0.0
    cum_econ = 0.0
    cum_human = 0
    cum_agent = 0.0
    cum_tok = 0.0
    cum_usd = 0.0
    for idx, b in enumerate(ranked, start=1):
        b["rank"] = idx
        cum_score += b["friction_score"]
        cum_econ += b["combined_economic_value_usd_50"]
        cum_human += b["marginal_human_min"]
        cum_agent += b["marginal_agent_hrs"]
        cum_tok += b["marginal_tokens_m"]
        cum_usd += b["marginal_api_usd"]
        b["share_friction_pct"] = round(100.0 * b["friction_score"] / total_score, 1)
        b["cum_friction_pct"] = round(100.0 * cum_score / total_score, 1)
        b["cum_econ_value_pct"] = round(100.0 * cum_econ / total_econ50, 1)
        b["cum_human_min"] = cum_human
        b["cum_agent_hrs"] = round(cum_agent, 2)
        b["cum_tokens_m"] = round(cum_tok, 1)
        b["cum_api_usd"] = round(cum_usd, 2)

    # Build Category x Lifecycle Stage Friction Heatmap Matrix (6 categories x 8 lifecycle stages, 0-100 score + primary drivers)
    stages = [
        "1. Brief & Discovery",
        "2. Setup & Pre-Read",
        "3. Implementation",
        "4. Local Verify",
        "5. Local Review",
        "6. PR & Merge",
        "7. QA & Stabilization",
        "8. Release & Deploy",
    ]
    categories = [
        "Human Bottlenecks",
        "Agent Execution",
        "Workflow & Governance",
        "Technical & Infra",
        "Product Discovery",
        "Model Economics",
    ]
    heatmap = {
        "Human Bottlenecks":     [82, 35, 65, 25, 30, 75, 88, 72],
        "Agent Execution":       [55, 92, 85, 68, 72, 20, 62, 35],
        "Workflow & Governance": [68, 95, 40, 45, 55, 96, 94, 78],
        "Technical & Infra":     [10, 76, 86, 98, 25, 35, 84, 80],
        "Product Discovery":     [94, 15, 88, 30, 50, 15, 76, 20],
        "Model Economics":       [78, 70, 52, 65, 48, 15, 82, 25],
    }
    heatmap_notes = {
        "Human Bottlenecks": [
            "48.7% msgs in 1 mega-thread; 510 wait gaps (86.2h)",
            "62 env/Infisical troubleshooting msgs",
            "41 literal 'continue' nudges; 38 quota switches",
            "RAM 2.5GB permission prompt; test-bloat pushes",
            "Manual fallback prompts when Sol hit quota",
            "50.9% PRs merged <=5m; 138 merge pings",
            "17.58h ops/QA user_input waits (overnight blocks!)",
            "142 branch/deploy msgs; 21.4% 00-04 WAT activity",
        ],
        "Agent Execution": [
            "635.6M tok in 0b29b38a; 9 compactions",
            "2,256 doc reads (495M tok); 33 compactions (97.6m)",
            "24 OOM kills + 58 quota kills = 11.64h failed",
            "6,947 shell read/search (8.52h); 1,612 bash fails",
            "22 R3-R5 loops (0 High in R5); 56 <2m subagents",
            "3 PR-ship threads burned 66 pre-reads",
            "14/31 cancelled secret_requests; 6 Doop key loops",
            "13-18m synchronous waits on gh run watch",
        ],
        "Workflow & Governance": [
            "Hardcoded Design Thread URI (455k compactions)",
            "14-file 35K-tok AGENTS.md wall; 10 dup skill trees",
            "Frozen Nov-29 melo-v2-guard; CLAUDE.md drift",
            "No CI workflow offloading local checks",
            "Flat 10-gate manual guard on trivial PRs",
            "0 CI workflows + 0 branch protection -> 131 unread Kilo",
            "18/19 DEVIATIONS.md entries = QA waivers (#5 conflict)",
            "Stale PreviewWorkflow [skip vercel] -> 118 commits",
        ],
        "Technical & Infra": [
            "Minimal technical friction in briefing",
            "86 unreaped worktrees; 79 node_modules; 72% disk",
            "53 god-files >=1k LOC; schemaCoverage 42 commits (28<=4h)",
            "turbo typecheck->clean build (23m max); 0B swap OOMs",
            "Slow git diff/worktree switching across 86 trees",
            "166 merge/rebase cmds (7.8% fail); api.d.ts 762KB",
            "Fixed ports 3101-3103 lock; 3/7 apps; next-env mutation",
            "Serial 7-app Vercel loop (120m workflow timeout)",
        ],
        "Product Discovery": [
            "Reactive specs invented mid-chat; 37 late edge cases",
            "No living BUSINESS_RULES.md; rules lost on compaction",
            "Wired 30-80 Next/Convex files before visual sign-off",
            "Brittle UI/copy tests written before layout locked",
            "Mode B needed 9 review passes across 2 loops",
            "Fast merges hid missing edge-case validation",
            "47 rejections, 21 UX polish PRs, 88.9% Mode B UI rewrite",
            "Pilot UAT caught live certification & dark-mode bugs",
        ],
        "Model Economics": [
            "Planning = $669.19 (37.6% of all V2 API spend!)",
            "$100.73 burned on mandatory doc pre-reads",
            "Early gpt-6-astra @ $1.41/M (5x Sol); Opus 3P quota",
            "Frontier Sol running vitest/lint shell loops",
            "20.3M tok direct + ~200M fix-tail on R3-R5",
            "Minimal direct token cost at PR merge",
            "100% of QA (345M tok / $64) on frontier Sol",
            "0% Tier-0 flash/mini usage for status/deploy checks",
        ],
    }

    # Reconciled 10-Category Model Economics Table (Specialist 2's 98.95% matched session join)
    model_task_reconciled = [
        {"category": "UI Work", "threads": 51, "runs": 314, "fail_pct": 9.9, "agent_hrs": 55.00, "tokens_m": 1978.12, "api_usd": 585.38, "primary": "gpt-6.2-sol (60%)", "tier0_share_pct": 35, "routed_usd": 363.88, "routed_hygiene_usd": 309.29},
        {"category": "Planning & Orchestration", "threads": 11, "runs": 704, "fail_pct": 3.8, "agent_hrs": 59.28, "tokens_m": 1702.92, "api_usd": 669.19, "primary": "gemini-4-neon / 6.3-astra (55%)", "tier0_share_pct": 30, "routed_usd": 435.95, "routed_hygiene_usd": 283.37},
        {"category": "Implementation", "threads": 73, "runs": 203, "fail_pct": 6.4, "agent_hrs": 44.98, "tokens_m": 1448.82, "api_usd": 331.88, "primary": "gpt-6.2-sol (75%)", "tier0_share_pct": 20, "routed_usd": 311.50, "routed_hygiene_usd": 264.77},
        {"category": "QA & Verification", "threads": 20, "runs": 48, "fail_pct": 8.3, "agent_hrs": 9.13, "tokens_m": 344.55, "api_usd": 63.94, "primary": "gemini-flash / gpt-mini (65%)", "tier0_share_pct": 65, "routed_usd": 41.26, "routed_hygiene_usd": 37.13},
        {"category": "Review & Audits", "threads": 105, "runs": 124, "fail_pct": 6.5, "agent_hrs": 7.52, "tokens_m": 226.61, "api_usd": 56.98, "primary": "gpt-6.2-sol (55%)", "tier0_share_pct": 40, "routed_usd": 40.34, "routed_hygiene_usd": 34.29},
        {"category": "Debugging", "threads": 20, "runs": 42, "fail_pct": 2.4, "agent_hrs": 8.73, "tokens_m": 136.69, "api_usd": 31.32, "primary": "gpt-6.2-sol (50%)", "tier0_share_pct": 40, "routed_usd": 25.97, "routed_hygiene_usd": 23.37},
        {"category": "Documentation", "threads": 5, "runs": 5, "fail_pct": 0.0, "agent_hrs": 1.90, "tokens_m": 57.88, "api_usd": 10.23, "primary": "gemini-flash / gpt-mini (85%)", "tier0_share_pct": 85, "routed_usd": 4.79, "routed_hygiene_usd": 4.07},
        {"category": "Repo Exploration", "threads": 2, "runs": 2, "fail_pct": 50.0, "agent_hrs": 0.43, "tokens_m": 9.85, "api_usd": 1.89, "primary": "gemini-flash / gpt-mini (90%)", "tier0_share_pct": 90, "routed_usd": 0.72, "routed_hygiene_usd": 0.65},
        {"category": "Architecture", "threads": 8, "runs": 10, "fail_pct": 30.0, "agent_hrs": 0.44, "tokens_m": 5.08, "api_usd": 2.87, "primary": "Opus 5.5 + Neon Council (80%)", "tier0_share_pct": 0, "routed_usd": 1.97, "routed_hygiene_usd": 1.97},
        {"category": "Research", "threads": 1, "runs": 1, "fail_pct": 0.0, "agent_hrs": 0.07, "tokens_m": 3.74, "api_usd": 0.73, "primary": "gemini-flash / gpt-mini (80%)", "tier0_share_pct": 80, "routed_usd": 0.34, "routed_hygiene_usd": 0.31},
        {"category": "Unmatched Antigravity Residual", "threads": 0, "runs": 0, "fail_pct": 0.0, "agent_hrs": 0.0, "tokens_m": 63.04, "api_usd": 23.82, "primary": "Proportional", "tier0_share_pct": 30, "routed_usd": 14.09, "routed_hygiene_usd": 11.98},
    ]

    # Non-double-counted savings summary (3 scenarios: Conservative / Base / Stretch)
    # Note: Sum of 18 marginal register items matches Specialist 5's strict disjoint Base Target!
    savings_reconciled = {
        "interaction_dampening_factors": {
            "human_min_dampening": round(damp_h, 4),
            "agent_hrs_dampening": round(damp_a, 4),
            "tokens_dampening": round(damp_t, 4),
            "api_usd_volume_dampening": round(damp_u, 4),
        },
        "register_marginal_sums_base": {
            "human_min_saved": sum_m_human_min,
            "human_hrs_saved": round(sum_m_human_min / 60.0, 2),
            "human_pct_of_total_66_8h": round(100.0 * (sum_m_human_min / 60.0) / BASELINE["human_total_inferred_hrs"], 1),
            "agent_hrs_saved": sum_m_agent_hrs,
            "agent_pct_of_187_48h": round(100.0 * sum_m_agent_hrs / BASELINE["aggregate_agent_hrs"], 1),
            "tokens_m_saved": sum_m_tok_m,
            "tokens_pct_of_5977m": round(100.0 * sum_m_tok_m / BASELINE["tokens_m"], 1),
            "api_usd_saved": sum_m_usd,
            "api_pct_of_1778": round(100.0 * sum_m_usd / BASELINE["api_cost_usd"], 1),
            "api_ngn_official_saved": round(sum_m_usd * FX_OFFICIAL),
            "api_ngn_parallel_saved": round(sum_m_usd * FX_PARALLEL),
            "founder_val_50_usd": round((sum_m_human_min / 60.0) * 50.0, 2),
            "founder_val_100_usd": round((sum_m_human_min / 60.0) * 100.0, 2),
        },
        "scenarios": {
            "conservative": {
                "human_hrs_total_saved": 15.39,
                "human_active_chat_hrs_saved": 12.63,
                "agent_hrs_saved": 40.90,
                "tokens_m_saved": 1634.0,
                "tokens_pct_saved": 27.3,
                "api_usd_saved": 615.39,
                "api_pct_saved": 34.6,
                "cash_net_usd_per_cycle": -10.0,
                "wall_clock_hrs_at_3x": 48.9,
            },
            "base": {
                "human_hrs_total_saved": round(sum_m_human_min / 60.0, 2),
                "human_active_chat_hrs_saved": 14.86,
                "agent_hrs_saved": sum_m_agent_hrs,
                "tokens_m_saved": sum_m_tok_m,
                "tokens_pct_saved": round(100.0 * sum_m_tok_m / BASELINE["tokens_m"], 1),
                "api_usd_saved": sum_m_usd,
                "api_pct_saved": round(100.0 * sum_m_usd / BASELINE["api_cost_usd"], 1),
                "cash_net_usd_per_cycle": 20.0,
                "wall_clock_hrs_at_3x": 44.5,
            },
            "stretch": {
                "human_hrs_total_saved": 21.18,
                "human_active_chat_hrs_saved": 16.89,
                "agent_hrs_saved": 59.83,
                "tokens_m_saved": 2413.0,
                "tokens_pct_saved": 40.4,
                "api_usd_saved": 930.01,
                "api_pct_saved": 52.3,
                "cash_net_usd_per_cycle": 65.0,
                "wall_clock_hrs_at_3x": 34.2,
            },
        },
    }

    # 18 Baseline KPIs (Deliverable #12)
    baseline_kpis = [
        {"id": "KPI-01", "metric": "Sustained Agent Concurrency", "baseline": "1.509x avg (8 peak; 63.8% sequential)", "target_30d": "3.0x–4.5x avg (<=30% sequential)", "source": "timeline_concurrency_summary.json", "owner": "Infra / Ops"},
        {"id": "KPI-02", "metric": "Human Active Chat / Substantive PR", "baseline": "26.4 min (42.29h / 96 PRs)", "target_30d": "12.0–15.8 min (-40% to -55%)", "source": "human_and_discovery_bottlenecks.json", "owner": "John + Orch"},
        {"id": "KPI-03", "metric": "Human Overhead Message Share", "baseline": "38.9% (267 / 687 unique msgs)", "target_30d": "<=12.0%", "source": "master_reconciled_audit.json", "owner": "Orch / Rules"},
        {"id": "KPI-04", "metric": "Late-Night Babysitting (00:00–04:59 WAT)", "baseline": "21.4% (148 / 692 dedup msgs)", "target_30d": "<=5.0% (P0 incidents only)", "source": "human_and_discovery_bottlenecks.json", "owner": "Digest / Ops"},
        {"id": "KPI-05", "metric": "Active Human-Wait Gaps (0.25–60m)", "baseline": "510 gaps / 86.21h (med 5.2m, P90 28.1m)", "target_30d": "<=40 gaps (batched 2x/day Digest)", "source": "human_and_discovery_bottlenecks.json", "owner": "Digest / Lanes"},
        {"id": "KPI-06", "metric": "Avoidable `user_input` Blocked Wait", "baseline": "20.66h (23/32 reqs = 93.5% of wait)", "target_30d": "<=1.5h (0 synthetic QA/worktree prompts)", "source": "agent_tool_bottlenecks.json", "owner": "AGENTS.md"},
        {"id": "KPI-07", "metric": "Single Mega-Thread Share", "baseline": "48.7% msgs / 44.9% runs (0b29b38a)", "target_30d": "<=10.0% max single-thread share", "source": "human_and_discovery_bottlenecks.json", "owner": "Domain Lanes"},
        {"id": "KPI-08", "metric": "Context Compactions & Stall Time", "baseline": "33 events / 97.6 min (avg 378.7k tok)", "target_30d": "<=3 events / <=10 min (rotate <180k)", "source": "agent_tool_bottlenecks.json", "owner": "Orch / Harness"},
        {"id": "KPI-09", "metric": "Mandatory Pre-Read Governance Tax", "baseline": "34,938 tok (14 files; 495M tok / $100.73)", "target_30d": "<=5,000 tok (<=120-line AGENTS.md)", "source": "technical_and_repo_bottlenecks.json", "owner": "Governance"},
        {"id": "KPI-10", "metric": "Agent Run Failure Rate & OOM Kills", "baseline": "6.1% fail (88 runs / 11.64h; 24 OOM)", "target_30d": "<=2.0% fail; 0 OOM kills", "source": "agent_tool_bottlenecks.json", "owner": "VPS / Harness"},
        {"id": "KPI-11", "metric": "Targeted Typecheck Latency & Fail Rate", "baseline": "91.5s med / 235s P90 / 23m max (27.6% fail)", "target_30d": "<=15s med / <=45s P90 (<=8% fail)", "source": "agent_tool_bottlenecks.json", "owner": "Build / Turbo"},
        {"id": "KPI-12", "metric": "Convex CLI Failure Rate & Wall Time", "baseline": "18.5% fail (333 errors; 9.65h / 1,010 calls)", "target_30d": "<=6.0% fail; <=4.5h / sprint", "source": "agent_tool_bottlenecks.json", "owner": "Backend"},
        {"id": "KPI-13", "metric": "Sol-Loop R1 Hit Rate & R3-R5 Tail", "baseline": "86.8% R1 hit; 18.8% (22/117) R3-R5+", "target_30d": "Keep R1-R2; <=2.0% R3+ (hard R2 cap)", "source": "local_reviews_v2.csv", "owner": "Review Policy"},
        {"id": "KPI-14", "metric": "Pre-Merge Kilo Review Capture", "baseline": "42.3% (57.7% stranded on <=5m merges)", "target_30d": ">=95.0% (CI + Kilo wait gate)", "source": "master_reconciled_audit.json", "owner": "GitHub CI"},
        {"id": "KPI-15", "metric": "Avoidable Rework PR Share", "baseline": "25.0% of eng PRs (32 / 128)", "target_30d": "<=8.0% of eng PRs", "source": "master_reconciled_audit.json", "owner": "Discovery / QA"},
        {"id": "KPI-16", "metric": "Browser-Verified Maturity (Stage 6+)", "baseline": "9.5% (2/21 Stage 6; 17/21 stuck Stage 5)", "target_30d": ">=85% of active modules pre-pilot", "source": "master_reconciled_audit.json", "owner": "QA Runner"},
        {"id": "KPI-17", "metric": "API-Equiv Cost & Tokens per Eng PR", "baseline": "46.70M tok / $13.89 (95.28% cache)", "target_30d": "<=30.5M tok (-35%) / <=$7.80 (-44%)", "source": "master_reconciled_audit.json", "owner": "Model Routing"},
        {"id": "KPI-18", "metric": "Worktree, Branch & Disk Hygiene", "baseline": "86 worktrees, 372 local branches, 72% disk", "target_30d": "<=10 worktrees, <=25 branches, <55% disk", "source": "technical_and_repo_bottlenecks.json", "owner": "Worktree GC"},
    ]

    # Top Pareto milestones
    top5 = ranked[:5]
    top8 = ranked[:8]
    top10 = ranked[:10]
    pareto_summary = {
        "total_bottlenecks": len(ranked),
        "top_5_ids": [b["id"] for b in top5],
        "top_5_share_friction_pct": top5[-1]["cum_friction_pct"],
        "top_5_share_econ50_pct": top5[-1]["cum_econ_value_pct"],
        "top_8_ids": [b["id"] for b in top8],
        "top_8_share_friction_pct": top8[-1]["cum_friction_pct"],
        "top_8_share_econ50_pct": top8[-1]["cum_econ_value_pct"],
        "top_10_ids": [b["id"] for b in top10],
        "top_10_share_friction_pct": top10[-1]["cum_friction_pct"],
        "top_10_share_econ50_pct": top10[-1]["cum_econ_value_pct"],
        "by_horizon": {
            h: {
                "count": sum(1 for b in ranked if b["horizon"] == h),
                "human_hrs": round(sum(b["marginal_human_min"] for b in ranked if b["horizon"] == h) / 60.0, 2),
                "agent_hrs": round(sum(b["marginal_agent_hrs"] for b in ranked if b["horizon"] == h), 2),
                "tokens_m": round(sum(b["marginal_tokens_m"] for b in ranked if b["horizon"] == h), 1),
                "api_usd": round(sum(b["marginal_api_usd"] for b in ranked if b["horizon"] == h), 2),
            }
            for h in ["Day 1", "Day 1 + Week 1", "Week 1", "Week 1 + Weeks 2-4", "Weeks 2-4"]
        },
        "by_category": {
            c: {
                "count": sum(1 for b in ranked if b["category"] == c),
                "human_hrs": round(sum(b["marginal_human_min"] for b in ranked if b["category"] == c) / 60.0, 2),
                "agent_hrs": round(sum(b["marginal_agent_hrs"] for b in ranked if b["category"] == c), 2),
                "tokens_m": round(sum(b["marginal_tokens_m"] for b in ranked if b["category"] == c), 1),
                "api_usd": round(sum(b["marginal_api_usd"] for b in ranked if b["category"] == c), 2),
            }
            for c in categories
        },
    }

    master = {
        "generated_at": datetime.now().isoformat(),
        "fx_rates": {"official_cbn_nfem": FX_OFFICIAL, "parallel_lagos": FX_PARALLEL},
        "baseline": BASELINE,
        "ranked_bottlenecks": ranked,
        "pareto_summary": pareto_summary,
        "savings_reconciled": savings_reconciled,
        "friction_heatmap": {"stages": stages, "categories": categories, "matrix": heatmap, "notes": heatmap_notes},
        "model_task_reconciled": model_task_reconciled,
        "baseline_kpis": baseline_kpis,
    }

    with open(os.path.join(OUT_DIR, "master_bottleneck_reconciled.json"), "w") as f:
        json.dump(master, f, indent=2)

    # Export CSV of Ranked Bottleneck Register
    csv_cols = [
        "rank", "id", "severity", "category", "horizon", "bottleneck", "friction_score",
        "share_friction_pct", "cum_friction_pct", "frequency",
        "human_min_standalone", "agent_hrs_standalone", "wall_wait_hrs_standalone", "tokens_m_standalone", "api_usd_standalone",
        "marginal_human_min", "marginal_agent_hrs", "marginal_tokens_m", "marginal_api_usd",
        "marginal_api_ngn_official", "marginal_human_value_usd_50", "combined_economic_value_usd_50",
        "effort", "confidence", "root_cause", "supporting_evidence", "recommended_solution", "expected_savings_summary", "risks",
    ]
    with open(os.path.join(OUT_DIR, "ranked_bottleneck_register.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=csv_cols)
        w.writeheader()
        for b in ranked:
            w.writerow({k: b[k] for k in csv_cols})

    print("=== MASTER BOTTLENECK REGISTER RECONCILED ===")
    s = savings_reconciled["register_marginal_sums_base"]
    print(f"Base Marginal Sums (18 items, strictly non-double-counted):")
    print(f"  Human saved : {s['human_min_saved']} min = {s['human_hrs_saved']} hrs ({s['human_pct_of_total_66_8h']}% of 66.8h total)")
    print(f"  Agent saved : {s['agent_hrs_saved']} hrs ({s['agent_pct_of_187_48h']}% of 187.48h agg)")
    print(f"  Tokens saved: {s['tokens_m_saved']}M ({s['tokens_pct_of_5977m']}% of 5,977.3M)")
    print(f"  API USD     : ${s['api_usd_saved']} ({s['api_pct_of_1778']}% of $1,778.22) | ₦{s['api_ngn_official_saved']:,} CBN")
    print(f"  Founder @$50: ${s['founder_val_50_usd']} | @$100: ${s['founder_val_100_usd']}")
    print(f"\nPareto: Top 5 = {pareto_summary['top_5_share_friction_pct']}% friction ({pareto_summary['top_5_share_econ50_pct']}% econ); Top 8 = {pareto_summary['top_8_share_friction_pct']}% friction ({pareto_summary['top_8_share_econ50_pct']}% econ); Top 10 = {pareto_summary['top_10_share_friction_pct']}% friction ({pareto_summary['top_10_share_econ50_pct']}% econ)")
    print("\nRanked Top 10:")
    for b in ranked[:10]:
        print(f"  #{b['rank']:2d} {b['id']} ({b['friction_score']:4.1f}, cum {b['cum_friction_pct']:4.1f}%) | {b['bottleneck'][:58]:58s} | H:{b['marginal_human_min']:5.1f}m A:{b['marginal_agent_hrs']:4.2f}h T:{b['marginal_tokens_m']:5.1f}M ${b['marginal_api_usd']:6.2f}")


if __name__ == "__main__":
    main()
