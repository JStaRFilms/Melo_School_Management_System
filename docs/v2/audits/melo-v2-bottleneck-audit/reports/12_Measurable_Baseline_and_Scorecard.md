# Measurable Baseline & 30-Day Operational Scorecard (Deliverable #12)

**Baseline Capture Date:** December 21, 2026 (`2026-11-28 15:02 WAT` – `2026-12-21 15:42 WAT`, 23.03 calendar days)  
**Reproducible Snapshot Script:** Run `python3 melo-v2-bottleneck-audit/scripts/capture_baseline_snapshot.py` (strictly read-only) in 30 days alongside `01_extract_agent_tool_bottlenecks.py` and `02_extract_human_and_discovery_bottlenecks.py` to measure exact real-world improvement deltas with zero guesswork.

---

## 1. Master 18-KPI Baseline vs 30-Day Melo V2.5 Targets

| KPI ID | Operational Metric | Dec 21, 2026 Baseline (Directly Measured) | 30-Day Target (Melo V2.5) | Measurement Source / Query | Owner |
|---|---|---|---|---|---|
| **KPI-01** | **Sustained Agent Concurrency** | **1.509x avg** (`8` peak; `63.8%` sequential wall-clock) | **3.0x–4.5x avg** (`<=30%` sequential) | `timeline_concurrency_summary.json` (`aggregate_hrs / union_hrs`) | Infra / Ops |
| **KPI-02** | **Human Active Chat / Substantive PR** | **26.4 min** (`42.29h / 96` substantive PRs) | **12.0–15.8 min** (**-40% to -55%**) | `human_and_discovery_bottlenecks.json` (15m session cap) | John + Orch |
| **KPI-03** | **Human Overhead Message Share** | **38.9%** (`267 / 687` unique human msgs) | **<=12.0%** | `master_reconciled_audit.json` (`overhead / unique`) | Orch / Rules |
| **KPI-04** | **Late-Night Babysitting (`00:00–04:59 WAT`)** | **21.4%** (`148 / 692` dedup msgs) | **<=5.0%** (P0 incidents only) | `human_and_discovery_bottlenecks.json` (`late_night_pct`) | Digest / Ops |
| **KPI-05** | **Active Human-Wait Gaps (`0.25–60m`)** | **510 gaps / 86.21h** (med `5.2m`, P90 `28.1m`) | **<=40 gaps/cycle** (2×/day Digest) | `human_and_discovery_bottlenecks.json` | Digest / Lanes |
| **KPI-06** | **Avoidable `user_input` Blocked Wait** | **20.66h** (`23 / 32` reqs = **93.5%** of `22.10h` wait) | **<=1.5h** (`0` synthetic QA/worktree prompts) | `agent_tool_bottlenecks.json` (`runtime_requests`) | `AGENTS.md` |
| **KPI-07** | **Single Mega-Thread Share** | **48.7% msgs / 44.9% runs** (`0b29b38a`) | **<=10.0%** max single-thread share | `human_and_discovery_bottlenecks.json` | Domain Lanes |
| **KPI-08** | **Context Compactions & Stall Time** | **33 events / 97.6 min** (avg `378.7k -> 78.8k` tok) | **<=3 events / <=10 min** (rotate `<180k`) | `agent_tool_bottlenecks.json` (`compactions`) | Orch / Harness |
| **KPI-09** | **Mandatory Pre-Read Governance Tax** | **34,938 tok** (14 files; **495.05M tok / $100.73**) | **<=5,000 tok** (`<=120`-line `AGENTS.md`) | `technical_and_repo_bottlenecks.json` | Governance |
| **KPI-10** | **Agent Run Failure Rate & Host OOM Kills** | **6.1% fail** (`88` runs / `11.64h`; **24 OOM kills**) | **<=2.0% fail; 0 OOM kills** | `agent_tool_bottlenecks.json` + `statev2.sqlite` | VPS / Harness |
| **KPI-11** | **Targeted Typecheck Speed & Fail Rate** | **91.5s med / 235s P90 / 23.0m max** (`27.6%` fail) | **<=15s med / <=45s P90** (`<=8%` fail) | `agent_tool_bottlenecks.json` (`typecheck_targeted`) | Build / Turbo |
| **KPI-12** | **Convex CLI Failure Rate & Wall Time** | **18.5% fail** (`333` errors; `9.65h / 1,010` calls) | **<=6.0% fail; <=4.5h/sprint** | `agent_tool_bottlenecks.json` (`convex_cli`) | Backend |
| **KPI-13** | **Sol-Loop R1 Hit Rate & R3–R5 Tail** | **86.8% R1 hit; 18.8% (`22/117`) R3–R5+** (`0` High in R5) | **Keep R1–R2; <=2.0% R3+** (hard R2 cap) | `local_reviews_v2.csv` | Review Policy |
| **KPI-14** | **Pre-Merge Kilo Review Capture Rate** | **42.3%** (`57.7%` / `131` stranded on `<=5m` merges) | **>=95.0%** (CI + Kilo wait gate) | `master_reconciled_audit.json` | GitHub CI |
| **KPI-15** | **Avoidable Rework PR Share** | **25.0%** of eng PRs (`32 / 128`) | **<=8.0%** of eng PRs | `master_reconciled_audit.json` (`pr_taxonomy`) | Discovery / QA |
| **KPI-16** | **Browser-Verified Maturity (Stage 6+)** | **9.5%** (`2/21` Stage 6; `17/21` stuck Stage 5) | **>=85%** of active modules pre-pilot | `master_reconciled_audit.json` (`feature_modules`) | QA Runner |
| **KPI-17** | **API-Equiv Cost & Tokens / Eng PR** | **46.70M tok / $13.89** (`95.28%` cache hit) | **<=30.5M tok (-35%) / <=$7.80 (-44%)** | `master_reconciled_audit.json` | Model Routing |
| **KPI-18** | **Worktree, Branch & Host Disk Hygiene** | **86 worktrees, 372 local branches, 72% disk, 0 B swap** | **<=10 worktrees, <=25 branches, <55% disk, >=16G swap** | `capture_baseline_snapshot.py` | Worktree GC |

---

## 2. Automated Verification Protocol (30-Day Re-Audit Cadence)

1. **Day 1 Evening Check:** Run `python3 melo-v2-bottleneck-audit/scripts/capture_baseline_snapshot.py` — verify `host_swap_gib >= 16.0`, `active_worktrees <= 10`, `turbo_build_cache_enabled == true`, `turbo_typecheck_depends_on_build == false`, `agents_md_lines <= 120`.
2. **Day 7 End-of-Week Check:** Re-run snapshot — verify `host_ram_gib >= 32.0`, `github_ci_workflows_on_v2 >= 2`, and inspect 7-day PR merge times (confirm `0%` blind `<3m` merges on non-`sol-reviewed` PRs).
3. **Day 30 Full Operational Re-Audit:** Re-run `01_extract_agent_tool_bottlenecks.py` and `02_extract_human_and_discovery_bottlenecks.py` over the next 30-day thread window and compare all 18 KPIs directly against Tab `6_Baseline_KPI_Scorecard` in [Melo_V2_Ranked_Bottleneck_Register.xlsx](../artifacts/Melo_V2_Ranked_Bottleneck_Register.xlsx).
