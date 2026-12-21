# Development Friction Heatmap — Category × Lifecycle Stage Analysis

**Interactive Visual Version (with clickable forensic cells, 24-hour WAT late-night bleed chart, Pareto curve & model routing visuals):**  
Open [Melo_V2_Friction_Heatmap_and_Dashboard.html](../artifacts/Melo_V2_Friction_Heatmap_and_Dashboard.html) (100% offline self-contained HTML/SVG).  
**Editable Spreadsheet Tab:** Tab `5_Friction_Heatmap` in [Melo_V2_Ranked_Bottleneck_Register.xlsx](../artifacts/Melo_V2_Ranked_Bottleneck_Register.xlsx).

---

## 1. 6 × 8 Development Friction Matrix (`0 = Low`, `100 = Critical Bottleneck`)

| Category \ Stage | 1. Brief & Discovery | 2. Setup & Pre-Read | 3. Implementation | 4. Local Verify | 5. Local Review | 6. PR & Merge | 7. QA & Stabilization | 8. Release & Deploy | **Row Avg** |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Workflow & Governance** | 68 | **95** | 40 | 45 | 55 | **96** | **94** | 78 | **71.4** |
| **Technical & Infra** | 10 | 76 | **86** | **98** | 25 | 35 | **84** | 80 | **61.8** |
| **Agent Execution** | 55 | **92** | **85** | 68 | 72 | 20 | 62 | 35 | **61.1** |
| **Human Bottlenecks** | **82** | 35 | 65 | 25 | 30 | 75 | **88** | 72 | **59.0** |
| **Model Economics** | 78 | 70 | 52 | 65 | 48 | 15 | **82** | 25 | **54.4** |
| **Product Discovery** | **94** | 15 | **88** | 30 | 50 | 15 | 76 | 20 | **48.5** |
| **Stage Avg Friction** | **64.5** | **63.8** | **69.3** | **55.2** | **46.7** | **42.7** | **81.0** | **51.7** | **59.4** |

### Red-Zone Hotspots (`Score >= 85` — The 10 Hottest Friction Cells in Melo V2)
1. **Technical × Local Verify (`98/100`):** `turbo typecheck -> rmSync('.next') + next build --webpack` (`cache: false`, `--concurrency=1`) hit 91.5s med / 23.0m max; `vitest` `fileParallelism: false` serialized 146 Convex tests (506s SIGTERM); `convex_cli` failed 333 times (9.65h); 35 bash OOM kills on 0 B swap.
2. **Governance × PR & Merge (`96/100`):** Zero GitHub Actions CI + zero branch protection -> 50.9% merged `<=5m` -> 57.7% (131/227) Kilo inline comments unread -> 7 escaped P1s (`#353`).
3. **Governance × Setup & Pre-Read (`95/100`):** 14–16 file `AGENTS.md` mandatory chain (~35K–41K tokens) + 10 duplicated global skill folders (203/244 drifted) + obsolete `TEAM_ONBOARDING.md` read 178 times.
4. **Product Discovery × Brief & Discovery (`94/100`):** Reactive specs invented in late-night chat; 37 mid-build edge cases; no living `BUSINESS_RULES.md`.
5. **Governance × QA & Stabilization (`94/100`):** 18/19 `DEVIATIONS.md` entries were browser QA waivers (#5 repo conflict hotspot) while 17/21 modules stayed stuck at Stage 5.
6. **Agent × Setup & Pre-Read (`92/100`):** 2,256 governance doc reads burned **495.05M tokens ($100.73 = 8.28% of V2)**; 33 compactions lost 97.6m.
7. **Human × QA & Stabilization (`88/100`):** 17.58h of the 22.10h `user_input` waits were ops/QA/permission prompts (including 4.65h & 4.45h overnight stalls).
8. **Product Discovery × Implementation (`88/100`):** Wiring 30–80 full-stack files before visual/edge-case sign-off triggered 47 rejections, 21 UX polish PRs, and Mode B's 88.9% UI rewrite.
9. **Technical × Implementation (`86/100`):** 53 TS god-files `>=1,000` LOC (`schema.ts` 5,128, `billing.ts` 4,259) + 5-file schema merge-conflict cascade (`schemaCoverageRegistry.json` 28 touches `<=4h`).
10. **Agent × Implementation (`85/100`):** 24 host `oom_kill` runs (6.74h) + 58 quota kills (3.87h) killed 21 deep-work runs `>=10m` (up to 66.5m).

---

## 2. 24-Hour WAT Human Interruption Heatmap (`n = 692` Deduplicated Messages)

| WAT Hour Band | Messages | % Share | Operational Pattern |
|---|---:|---:|---|
| **00:00 – 04:59 WAT (Late-Night Bleed)** | **148** | **21.4%** | Overnight babysitting of Mode B billing, UI polish, quota switches & stalls (longest session: 108.1m on Dec 11 `03:07–04:56 WAT`) |
| **05:00 – 08:59 WAT (Early Morning)** | 46 | 6.6% | Unblocking overnight `user_input` QA/permission stalls (`[20]`, `[28]`) |
| **09:00 – 12:59 WAT (Morning Block)** | 109 | 15.8% | Morning triage, Doop reviews, PR approvals |
| **13:00 – 17:59 WAT (Afternoon Peak)** | 184 | 26.6% | Peak parallel agent orchestration (concurrency 6–8 on Dec 11–16) |
| **18:00 – 23:59 WAT (Evening Sprint)** | **205** | **29.6%** | Heaviest interactive design & build sessions (longest 30m-cap session: 187.6m on Dec 5 `18:00–21:08 WAT`) |

**Target State (V2.5):** Moving non-P0 prompts into **10:00 & 17:00 WAT Decision Digests** with **Tier-A pre-authorized synthetic QA + auto-failover** cuts the `00:00–04:59 WAT` red zone from **21.4% -> <=5.0%**.
