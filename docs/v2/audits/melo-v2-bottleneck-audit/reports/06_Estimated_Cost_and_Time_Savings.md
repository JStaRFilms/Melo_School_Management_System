# Estimated Cost & Time Savings — Non-Double-Counted Reconciliation, Pareto & Critical Path

**FX Standard (2026-12-21):** Official CBN NFEM **₦1,399/USD** | Lagos Parallel **₦1,525/USD**  
**Canonical Baseline (23.03-Day V2 Core):** `66.80h` total inferred human time (`42.29h` active chat), `187.48h` aggregate agent runtime (`124.27h` wall-clock union @ `1.509x` avg concurrency), `5,977.29M` tokens (`$1,778.22` API-equiv), `$224.98` allocated cash (`$173.81` AI subs + `$51.17` infra = `10.23x` arbitrage).

---

## 1. Anti-Double-Counting Mathematical Methodology

Summing individual bottleneck estimates naively produces inflated savings because overlapping fixes draw from the same waste pools (e.g., preventing a rejected UI PR also avoids the slow `typecheck`, Convex CLI, and Sol-loop passes that PR triggered). This audit enforces **four strict accounting rules**:

1. **Mutually Exclusive Disjoint Pool Partitioning:** Baseline hours and tokens are divided into non-overlapping pools (`P1 ∩ P2 = ∅`) before applying realistic capture rates.
2. **Multiplicative Residual Layering:** Structural optimizations apply *only* to the surviving residual base:
   `S_total = 1 - (1 - s_waste) × (1 - s_context) × (1 - s_verify)`
   Tier-0 model routing (`BN-02`) reduces **unit price (`$/1M`) only on post-compression surviving tokens** (`0.0M` token volume double-counted!).
3. **Explicit Interaction Dampening on the 18-Item Register:** Raw standalone marginal sums across the 18 bottlenecks (`1,305m` human, `69.2h` agent, `2,302M` tok, `$832.67` API) are explicitly dampened (`0.8524x` human, `0.7340x` agent, `0.8866x` tokens, `0.9240x` volume-USD) so the sum of all 18 register rows equals the mathematically verified disjoint Base Target to the exact decimal.
4. **Three Separate Financial Ledgers (Never Commingled):**
   - **Ledger 1 — Founder Opportunity Value** (`$50/hr` base, `$100/hr` senior)
   - **Ledger 2 — API-Equivalent Compute Capacity Unlocked** (reduces quota exhaustion & metered cost)
   - **Ledger 3 — Direct Cash P&L Impact** (flat-rate subscription consolidation net of VPS RAM upgrade — never assumes 1:1 cash refund from subscription-arbitraged token cuts!)

---

## 2. Reconciled Savings Waterfalls (Conservative / Base / Stretch)

### A. Human Time & Founder Opportunity Value (Baseline: 42.29h Active Chat / 66.80h Total Inferred)

| Scenario | Active Chat Saved (of 42.29h) | Total Inferred Saved (of 66.80h) | Per-Feature Chat (incl. Digest Batching vs 26.4m base) | Founder Value @ $50/hr (USD / CBN ₦ / Parallel ₦) | Founder Value @ $100/hr (USD / CBN ₦ / Parallel ₦) |
|---|---:|---:|---:|---|---|
| **Conservative (Low)** | **12.63h (-29.9%)** | **15.39h (-23.0%)** | **15.9m (-40%)** | **$769.50** / ₦1,076,531 / ₦1,173,488 | **$1,539.00** / ₦2,153,061 / ₦2,346,975 |
| **Base Target (Mid)** | **14.86h (-35.1%)** | **18.54h (-27.8%)** | **14.0m (-47%)** | **$927.00** / ₦1,296,873 / ₦1,413,675 | **$1,854.00** / ₦2,593,746 / ₦2,827,350 |
| **Stretch Ceiling (High)** | **16.89h (-39.9%)** | **21.18h (-31.7%)** | **11.9m (-55%)** | **$1,059.00** / ₦1,481,541 / ₦1,614,975 | **$2,118.00** / ₦2,963,082 / ₦3,229,950 |

*Separate Calendar Wait Reduction (NOT summed into active hours):* Eliminating 85%–90% of avoidable `user_input` waits cuts **17.6h–18.6h** of overnight/blocked stalls, and Digest batching removes **>60%** of the 86.21h active ping-pong gaps.

### B. Agent Compute & Wall-Clock Delivery Compression (Baseline: 187.48h Agg / 124.27h Wall-Clock)

| Scenario | Aggregate Agent-Hrs Saved | Remaining Agg Hrs | Wall-Clock @ 1.51x (Old) | Wall-Clock @ 3.0x (V2.5) | Wall-Clock @ 4.0x (V2.5) |
|---|---:|---:|---:|---:|---:|
| **Conservative (Low)** | **40.90h (-21.8%)** | 146.58h | 97.1h (-21.8%) | **48.9h (-60.7%)** | **36.6h (-70.5%)** |
| **Base Target (Mid)** | **50.79h (-27.1%)** | 136.69h | 90.6h (-27.1%) | **45.6h (-63.3%)** *(44.5h @ 3.07x)* | **34.2h (-72.5%)** |
| **Stretch Ceiling (High)** | **59.83h (-31.9%)** | 127.65h | 84.6h (-31.9%) | **42.5h (-65.8%)** | **31.9h (-74.3%)** |

### C. Tokens & API-Equivalent Compute Capacity Unlocked (Baseline: 5,977.3M Tok / $1,778.22)

| Scenario | Token Volume Saved (A: Waste + B1: Context + B2: Verify) | API-Equiv USD Saved (Volume + C: Routing) | % API Cut | CBN Official (₦) | Lagos Parallel (₦) | 30-Day Monthly Equiv (USD) |
|---|---:|---:|---:|---:|---:|---:|
| **Conservative (Low)** | **1,634.0M (-27.3%)** `[13.2% + 9.6% + 4.6%]` | **$615.39** `[$486.19 + $129.20]` | **-34.6%** | ₦860,931 | ₦938,470 | **$801.64 / mo** |
| **Base Target (Mid)** | **2,041.3M (-34.2%)** `[15.8% + 12.6% + 5.7%]` | **$782.76** `[$607.09 + $175.67]` | **-44.0%** | **₦1,095,081** | **₦1,193,709** | **$1,019.66 / mo** |
| **Stretch Ceiling (High)** | **2,413.0M (-40.4%)** `[18.2% + 15.5% + 6.6%]` | **$930.01** `[$717.96 + $212.05]` | **-52.3%** | ₦1,301,084 | ₦1,418,265 | **$1,211.48 / mo** |

### D. Direct Cash P&L Ledger (Baseline: $224.98 Allocated Cash / 23-Day Sprint)

| Scenario | Incremental VPS RAM Cost | Overflow Seat / Vercel Savings | Net Cash P&L (Per Sprint) | Net Cash P&L (Monthly) | CBN Official (₦/mo) |
|---|---:|---:|---:|---:|---:|
| **Conservative** | -$30/mo | +$20/mo | -$7.68 | **-$10.00 / mo** | -₦13,990 |
| **Base Target** | -$35/mo | +$55/mo | **+$15.35** | **+$20.00 / mo** | **+₦27,980** |
| **Stretch** | -$35/mo | +$100/mo | +$49.90 | **+$65.00 / mo** | +₦90,935 |

---

## 3. Pareto & Horizon Rollup (Where Value Unlocks Fastest)

| Implementation Horizon | Bottlenecks | Share of Friction | Human Saved | Agent Saved | Tokens Saved | API-Equiv Saved |
|---|---:|---:|---:|---:|---:|---:|
| **Day 1 (Pure Immediate)** | 4 (`BN-06, 09, 14, 17`) | 15.3% | 1.92h | 5.72h | 465.2M | $112.90 |
| **Day 1 + Week 1 (Hybrid)** | 6 (`BN-01, 03, 05, 08, 11, 15`) | **44.1%** | **9.80h** | **24.00h** | **813.0M** | **$263.33** |
| **Week 1 (Core Upgrades)** | 4 (`BN-02, 04, 10, 16`) | **27.9%** | **4.43h** | **11.74h** | **425.7M** | **$307.76** |
| **Week 1 + Weeks 2–4** | 1 (`BN-12`) | 3.7% | 0.85h | 2.20h | 70.9M | $18.48 |
| **Weeks 2–4 (Structural)** | 3 (`BN-07, 13, 18`) | 9.0% | 1.54h | 7.13h | 266.5M | $80.29 |
| **TOTAL (All 18 Items)** | **18** | **100.0%** | **18.54h** | **50.79h** | **2,041.3M** | **$782.76** |

**Key Strategic Takeaway:** Executing **Day 1 + Week 1** captures **87.3% of total friction**, **87.1% of founder time savings (`16.15h`)**, **81.6% of agent compute savings (`41.46h`)**, and **87.4% of API-equivalent savings (`$683.99`)**—before touching a single line of backend monolith refactoring!
