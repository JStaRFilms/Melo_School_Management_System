# Development timeline and concurrency reconstruction (Africa/Lagos WAT)

**Reporting timezone:** Africa/Lagos (WAT, UTC+1)  
**Primary datasets:** [timeline_concurrency_summary.json](../data/timeline_concurrency_summary.json), [daily_timeline.csv](../data/daily_timeline.csv), [agent_tree_and_deep_metrics.json](../data/agent_tree_and_deep_metrics.json).

## 1. Exact milestone chronology (WAT) `[Directly measured]`

| Milestone | Exact timestamp (WAT) | Evidence reference | Elapsed since kickoff |
|---|---|---|---|
| **First V2 planning activity (team kickoff)** | `2026-11-28 15:02:00 WAT` | `Phase 2 J star Films Studios - 2026_11_28 15_02 WAT - Notes by Gemini.pdf` + 14-slide deck | 0.0 hrs |
| **First AI V2 planning session** | `2026-11-29 00:56:34 WAT` | Thread `0b29b38a` (`Plan Melo's Next Architecture`, `antigravity_2`) | +9.9 hrs |
| **First V2 design activity** | `2026-11-29 01:44:42 WAT` | Thread `8baa7c74` (`Melo Admin Navigation Redesign`, `antigravity`) | +10.7 hrs |
| **3-Model Architecture Council** | `2026-11-29 15:47:36 WAT` | 5 delegated Council threads (`gpt-6.2-sol`, `claude-opus-5-5`, `gemini-4-neon`) | +1.03 days |
| **First V2 implementation commit** | `2026-11-29 16:02:05 WAT` | `7d5624f8` (`chore(v2): establish Melo V2 foundation, council blueprint, @school/ui`) | +1.04 days |
| **Doop visual design canvas created** | `2026-12-03 20:53:02 WAT` | Doop canvas `yDCUiwC-AF` (`Melo Design`, grew to 57 pages / 1,473 frames) | +5.24 days |
| **John's solo pivot** | `2026-12-03 22:02:00 WAT` | Human msg `[019]`: *"Forget about my team. I'll just have to do everything myself..."* | +5.29 days |
| **First substantial V2 PRs merged** | `2026-12-04 00:40–04:15 WAT` | PR `#183` (RBAC Route Registry) & PR `#186` (Immutable Kobo Finance Ledger) | +5.40 days |
| **Master V1 reconciliation (`#200`)** | `2026-12-05 00:55:20 WAT` | `5e4f6259` (`chore(v2): reconcile 32 master commits`, +35,582/-5,206) | +6.41 days |
| **First Bell Wave 1 & WWW rebuild** | `2026-12-06 16:00–22:00 WAT` | PR `#208` (`apps/www`), PR `#209` (First Bell Admin Home/Billing/Collections/Reports), PR `#214` (360 Profiles) | +8.04 days |
| **Mode B Split Billing & Paystack landed** | `2026-12-10 21:00–23:55 WAT` | PR `#222` (Mode B Split Billing), PR `#221` (Feature Flags), PR `#224/#225` (Timetable/Cover) | +12.25 days |
| **First V2 `apps/www` production merge** | `2026-12-12 01:41:00 WAT` | PR `#241` (Forest & Cream website promoted to `master`) | +13.44 days |
| **Peak UI migration & security audit day** | `2026-12-13` | 32 commits, 48 threads, 4 parallel security/code audits (`#269–#272`), Waves B1–B5 | +14.5 days |
| **Peak concurrency & UX polish peak** | `2026-12-15 12:07:59 WAT` | **8 simultaneous active agents**; 20 commits; first full V2 `master` promotion waves (`#332`, `#339`) | +16.88 days |
| **Multi-class billing & Production cutover** | `2026-12-16 to 2026-12-17 07:40 WAT` | PR `#369`, `#371`, `#374`, `#375/#376` (cert compat), PR `#379` (`release/production-cbddcdde`) | +18.69 days |
| **Final V2 audit window release** | `2026-12-21 15:42:34 WAT` | PR `#384–#389` (Perf, Test Purge, Billing Emails, Student Editor, Family) -> `#390/#391` (`preview`/`pilot`) | **23.03 days** |

## 2. Strict separation of time dimensions (never conflating parallel agent-hours with elapsed time)

| Time metric | Measured / derived value | Evidence label | Definition |
|---|---:|---|---|
| **Calendar elapsed time (kickoff -> #391)** | **23.028 days** (552.7 hrs / 3.29 wks) | Directly measured | `2026-11-28 15:02` to `2026-12-21 15:42 WAT` |
| **Calendar elapsed time (first AI -> #391)** | **22.615 days** (542.8 hrs) | Directly measured | `2026-11-29 00:56` to `2026-12-21 15:42 WAT` |
| **Active days (AI or Git) / Human active days** | **22 / 24** days (**20** human days) | Directly measured | Fully inactive days: `2026-12-18` (zero human/git; small Codex session only), `2026-12-19` (zero activity); human also inactive Nov 30, Dec 1 |
| **Active human chat time (5m / 15m / 30m caps)** | **22.9h / 42.3h / 67.1h** | Derived | Clustered from 702 message timestamps with 2m entry allowance |
| **Total inferred human attention time** | **~66.8 hours** | Estimated | 42.3h (15m chat) + 2.5h kickoff + 12h Doop review + 10h pilot UAT |
| **Agent wall-clock active union time** | **124.27 hours** | Directly measured | Interval union of all 1,453 V2 runs (overlapping runs counted ONCE) |
| **↳ Sequential execution time (concurrency = 1)** | **79.27 hours** (63.8% of union) | Directly measured | Wall-clock time with exactly 1 active agent |
| **↳ Parallel execution time (concurrency >= 2)** | **45.00 hours** (36.2% of union) | Directly measured | Wall-clock time with 2 to 8 concurrent active agents |
| **Aggregate agent runtime (sum of all runs)** | **187.48 agent-hours** | Directly measured | Sum of all run durations (NOT elapsed time!) |
| **Average concurrency (when active) / Peak** | **1.509x / 8 simultaneous agents** | Directly measured | Peak at `2026-12-15 12:07:59 WAT` |
| **Longest continuous human session (15m / 30m)** | **108.1 min** (Dec 11) / **187.6 min** (Dec 5) | Derived | Dec 11 `03:07–04:56 WAT`; Dec 5 `18:00–21:08 WAT` |
| **Time spent on local code review & audits** | **7.19 agent-hours** (3.84% of aggregate) | Directly measured | 103 genuine review/audit/council threads |
| **Time spent on failed / non-completed runs** | **14.75 agent-hours** (7.87% of aggregate) | Directly measured | 88 failed (11.64h) + 40 interrupted/cancelled/rolled back |
| **Idle / waiting time (wall-clock gap)** | **418.5 hours** (77.1% of 542.8h AI window) | Derived | Sleep, non-Melo projects (36% workstation share), human thinking/off-screen |

## 3. Daily development activity table (Africa/Lagos WAT) `[Directly measured]`

| WAT Date | Human msgs | Human active (15m) | Agent runs | Wall-clock hrs | Aggregate hrs | Peak conc. | API reqs | Tokens (M) | API USD | True-V2 commits | PRs merged |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-11-28 | 0 | 0m | 0 | 0.00 | 0.00 | 0 | 0 | 0.0 | $0.00 | 0 | 0 |
| 2026-11-29 | 8 | 24m | 23 | 1.15 | 1.44 | 4 | 133 | 19.7 | $15.79 | 2 | 0 |
| 2026-11-30 | 0 | 0m | 1 | 0.03 | 0.03 | 1 | 15 | 1.3 | $0.45 | 0 | 0 |
| 2026-12-01 | 0 | 0m | 0 | 0.00 | 0.00 | 0 | 1 | 0.1 | $0.03 | 0 | 0 |
| 2026-12-02 | 1 | 2m | 1 | 0.04 | 0.04 | 1 | 13 | 1.2 | $0.35 | 0 | 0 |
| 2026-12-03 | 14 | 58m | 26 | 2.66 | 3.74 | 4 | 645 | 95.3 | $34.18 | 1 | 0 |
| 2026-12-04 | 71 | 252m | 109 | 6.84 | 9.29 | 4 | 2,174 | 412.0 | $143.77 | 22 | 3 |
| 2026-12-05 | 78 | 296m | 115 | 8.21 | 11.41 | 5 | 2,616 | 476.3 | $152.90 | 18 | 6 |
| 2026-12-06 | 59 | 216m | 92 | 7.60 | 11.18 | 4 | 2,402 | 557.2 | $165.41 | 29 | 8 |
| 2026-12-07 | 12 | 41m | 14 | 1.09 | 1.18 | 2 | 336 | 71.1 | $23.16 | 4 | 0 |
| 2026-12-08 | 8 | 26m | 15 | 1.28 | 1.35 | 2 | 294 | 60.4 | $19.22 | 2 | 1 |
| 2026-12-09 | 15 | 55m | 24 | 2.41 | 2.68 | 3 | 685 | 128.4 | $37.68 | 3 | 0 |
| 2026-12-10 | 47 | 164m | 106 | 8.15 | 13.78 | 6 | 3,025 | 596.0 | $184.53 | 26 | 9 |
| 2026-12-11 | 83 | 312m | 163 | 11.42 | 18.81 | 7 | 3,924 | 799.2 | $228.59 | 36 | 15 |
| 2026-12-12 | 56 | 206m | 124 | 9.75 | 15.16 | 6 | 2,673 | 495.5 | $142.84 | 4 | 13 |
| 2026-12-13 | 44 | 188m | 191 | 14.33 | 25.03 | 7 | 4,038 | 747.7 | $213.43 | 32 | 31 |
| 2026-12-14 | 41 | 156m | 57 | 6.53 | 8.16 | 4 | 1,416 | 268.2 | $75.34 | 6 | 17 |
| 2026-12-15 | 89 | 316m | 185 | 13.71 | 22.93 | **8** | 3,262 | 591.3 | $152.94 | 20 | 32 |
| 2026-12-16 | 46 | 170m | 112 | 10.61 | 16.41 | 6 | 1,781 | 368.1 | $101.87 | 21 | 20 |
| 2026-12-17 | 13 | 50m | 51 | 8.21 | 12.15 | 5 | 817 | 151.6 | $44.08 | 3 | 4 |
| 2026-12-18 | 0 | 0m | 1 | 4.82 | 4.82 | 1 | 72 | 14.8 | $8.92 | 0 | 0 |
| 2026-12-19 | 0 | 0m | 0 | 0.00 | 0.00 | 0 | 0 | 0.0 | $0.00 | 0 | 0 |
| 2026-12-20 | 3 | 10m | 8 | 0.91 | 1.32 | 3 | 129 | 26.8 | $8.44 | 0 | 0 |
| 2026-12-21 | 14 | 55m | 35 | 4.52 | 6.57 | 4 | 555 | 121.5 | $33.99 | 7 | 8 |

- **Most productive days:** **Dec 13** (32 commits, 31 PRs merged, 191 runs, 25.0 aggregate agent-hrs, 747.7M tokens) and **Dec 15** (32 PRs merged, peak concurrency 8, 89 human messages, 22.9 aggregate agent-hrs) `[Directly measured]`.
- **Least productive active day:** **Dec 2** (1 human message, 1 run, 2.4 minutes, 1.2M tokens) and **Nov 30** (1 run, 1.8 minutes, 1.3M tokens) `[Directly measured]`.
- **Interactive Gantt visualization:** All top 50 overlapping workstreams are stored in `agent_tree_and_deep_metrics.json` and rendered interactively in Tab 2 of [Melo_V2_Audit_Dashboard.html](../artifacts/Melo_V2_Audit_Dashboard.html).
