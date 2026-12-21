# Conventional human team comparison: Bottom-up WBS and correlated 10,000-trial Monte Carlo model

**Methodology:** 17-discipline bottom-up Work Breakdown Structure (WBS) with Modified PERT three-point distributions (`O`, `M`, `P`), **10,000-trial correlated Gaussian-copula Monte Carlo simulation (`rho = 0.65`, deterministic `zlib.crc32` seed `20261221`)**, Brooks' Law non-linear scaling (`N^0.82`), and sequential critical-path floor.  
*Statistical Integrity Note:* Following Independent Sceptical Review, cross-discipline correlation (`rho = 0.65`) was enabled to prevent Central Limit Theorem over-compression of confidence intervals (widening P10–P90 from ±6.6% to realistic ±12%–15%; adding ±15% hourly-rate uncertainty yields ±20%–35%).  
**Primary datasets:** [economics_and_monte_carlo.json](../data/economics_and_monte_carlo.json), [human_team_comparison.csv](../data/human_team_comparison.csv), [Melo_V2_Forensic_Audit_Model.xlsx](../artifacts/Melo_V2_Forensic_Audit_Model.xlsx).

## 1. Bottom-up 17-discipline WBS (exact PERT person-hours) `[Estimated]`

| Discipline | John PO absorbable % | Achieved O / M / P | Achieved PERT mean | Remaining O / M / P | Remaining PERT mean | Total Prod-Ready PERT |
|---|---:|---|---:|---|---:|---:|
| Requirements discovery | 90% | 48 / 72 / 110 | 74.3h | 8 / 16 / 28 | 16.7h | 91.0h |
| Product management | 95% | 55 / 85 / 130 | 87.5h | 16 / 28 / 44 | 28.7h | 116.2h |
| UI/UX design | 50% | 120 / 180 / 260 | 183.3h | 16 / 28 / 45 | 28.8h | 212.1h |
| Frontend development | 0% | 320 / 460 / 680 | 473.3h | 40 / 72 / 115 | 73.8h | 547.1h |
| Backend development | 0% | 240 / 350 / 520 | 360.0h | 32 / 60 / 95 | 61.2h | 421.2h |
| Database engineering | 0% | 75 / 115 / 175 | 118.3h | 16 / 28 / 48 | 29.3h | 147.6h |
| Business logic | 0% | 130 / 195 / 290 | 200.0h | 24 / 42 / 70 | 43.7h | 243.7h |
| Integration | 0% | 70 / 110 / 170 | 113.3h | 24 / 45 / 75 | 46.5h | 159.8h |
| Testing | 15% | 95 / 145 / 220 | 149.2h | 80 / 130 / 210 | 135.0h | 284.2h |
| Code review | 10% | 85 / 130 / 195 | 133.3h | 20 / 36 / 56 | 36.7h | 170.0h |
| Bug fixing | 0% | 110 / 170 / 260 | 175.0h | 48 / 85 / 140 | 88.0h | 263.0h |
| DevOps | 10% | 35 / 55 / 85 | 56.7h | 20 / 36 / 60 | 37.3h | 94.0h |
| Documentation | 25% | 36 / 56 / 85 | 57.5h | 16 / 28 / 45 | 28.8h | 86.3h |
| Meetings and communication | 0% | 80 / 130 / 210 | 135.0h | 24 / 40 / 68 | 42.0h | 177.0h |
| Project coordination | 70% | 45 / 72 / 115 | 74.7h | 16 / 28 / 45 | 28.8h | 103.5h |
| Deployment | 10% | 24 / 38 / 60 | 39.3h | 24 / 42 / 72 | 44.0h | 83.3h |
| Post-release stabilisation | 0% | 16 / 28 / 48 | 29.3h | 64 / 110 / 180 | 114.0h | 143.3h |
| **TOTAL (BEFORE JOHN PO OFFSET)** | — | **1,584 / 2,391 / 3,613** | **2,460.0h** | **488 / 854 / 1,396** | **883.3h** | **3,343.3h** |

*Remaining production readiness (**883.3h**) equals **26.4%** of total production-ready effort (**3,343.3h**).*

## 2. Comparison A: Equivalent achieved verification level (full V2 scope, with John as PO) `[Estimated via Correlated Monte Carlo]`

Baseline actual V2: **3.29 calendar weeks** (23.03 days), **$3,565** fully loaded cash+John (@ $50/hr), or **$5,169** metered API+infra+John.

| Team model | FTE | Rate | Hrs (P50) | Person-mos | Wks (P50 / P80 / P90) | Cost USD (P50) | Cost P10–P90 (`rho=0.65`) | NGN Official | Cost ratio vs AI | Time ratio vs V2 |
|---|---:|---:|---:|---:|---|---:|---|---:|---:|---:|
| 1. One Experienced Full-Stack Developer | 1.0 | $45.0 | 1,992h | 12.4 | 58.59w / 63.5w / 66.01w | **$89,647** | $79.3k–$101.0k | ₦125.4M | 25.1x | 17.8x |
| 2. Two Senior Full-Stack Developers | 2.0 | $48.0 | 2,041h | 12.8 | 34.11w / 36.97w / 38.47w | **$97,972** | $87.1k–$110.5k | ₦137.1M | 27.5x | 10.4x |
| 3. Small Nigerian Startup Engineering Team | 4.0 | $16.5 | 2,083h | 13.0 | 20.77w / 22.49w / 23.33w | **$34,367** | $30.4k–$38.6k | ₦48.1M | 9.6x | 6.3x |
| 4. Well-Funded Nigerian Product Team | 6.5 | $28.0 | 2,122h | 13.3 | 15.04w / 16.28w / 16.9w | **$59,407** | $52.5k–$66.8k | ₦83.1M | 16.7x | 4.6x |
| 5. Nigerian Software Development Agency | 5.0 | $42.0 | 2,107h | 13.2 | 18.5w / 20.01w / 20.79w | **$88,508** | $78.2k–$99.5k | ₦123.8M | 24.8x | 5.6x |
| 6. International Remote Engineering Team | 5.5 | $68.0 | 2,110h | 13.2 | 17.0w / 18.43w / 19.19w | **$143,483** | $127.2k–$161.9k | ₦200.7M | 40.2x | 5.2x |
| 7. US-Based Product Engineering Team | 6.0 | $135.0 | 2,130h | 13.3 | 15.66w / 16.94w / 17.61w | **$287,540** | $254.7k–$323.4k | ₦402.3M | 80.7x | 4.8x |
| 8. Conventional Team Using Modern AI Assistants | 4.5 | $52.0 | 1,559h | 9.7 | 14.33w / 15.54w / 16.14w | **$81,065** | $71.8k–$91.3k | ₦113.4M | 22.7x | 4.4x |
| 9. Hybrid Human Team Using John's Agent Workflow | 2.5 | $45.0 | 580h | 3.6 | 8.12w / 8.78w / 9.14w | **$28,297** | $25.3k–$31.6k | ₦39.6M | 7.9x | 2.5x |

## 3. Comparison B: Full production-ready delivery & Minimum Viable Scope (MVS 62.4%) counter-check

Compare against AI-assisted full production readiness: **Scenario C2 = $9,915** (optimistic 120h QA, subsidized subs) or **$22,579–$42,997** (sceptical stress test: metered API + $2.5k–$5k tooling amort. + 250–350h QA). The rightmost column shows what a disciplined team would pay building **only the commercial revenue wedge (MVS = 62.4% of V2 scope, excluding 5 dormant preview modules)**.

| Team model | Prod-Ready Wks (w/ John PO) | Prod-Ready Cost (w/ John PO) | Prod-Ready Wks (No John PO) | Prod-Ready Cost (No John PO) | NGN Official (No John PO) | MVS 62.4% Prod-Ready (w/ John PO) |
|---|---:|---:|---:|---:|---:|---:|
| 1. One Experienced Full-Stack Developer | 80.22w | **$122,730** | 93.87w | **$143,616** | ₦200.9M | 49.88w / $76,313 |
| 2. Two Senior Full-Stack Developers | 46.6w | **$133,842** | 54.41w | **$156,279** | ₦218.6M | 29.1w / $83,584 |
| 3. Small Nigerian Startup Engineering Team | 28.21w | **$46,693** | 32.99w | **$54,601** | ₦76.4M | 17.65w / $29,211 |
| 4. Well-Funded Nigerian Product Team | 20.52w | **$81,054** | 23.8w | **$94,027** | ₦131.5M | 12.79w / $50,514 |
| 5. Nigerian Software Development Agency | 25.27w | **$120,895** | 29.32w | **$140,264** | ₦196.2M | 15.72w / $75,197 |
| 6. International Remote Engineering Team | 23.25w | **$196,169** | 27.01w | **$227,944** | ₦318.9M | 14.48w / $122,210 |
| 7. US-Based Product Engineering Team | 21.33w | **$391,576** | 24.78w | **$455,043** | ₦636.6M | 13.3w / $244,229 |
| 8. Conventional Team Using Modern AI Assistants | 19.58w | **$110,760** | 23.23w | **$131,415** | ₦183.8M | 12.22w / $69,158 |
| 9. Hybrid Human Team Using John's Agent Workflow | 11.37w | **$38,720** | 14.96w | **$50,256** | ₦70.3M | 7.08w / $24,135 |

## 4. Market compensation sources (dated December 2026)

- **Lagos local engineering salaries:** ₦13M–₦30M/yr base (Levels.fyi, Bebee) -> startup blended $16.5/hr (incl. 22% statutory/tooling overhead); top-tier Lagos fintech/product (Paystack/Flutterwave tier) $28/hr fully loaded.
- **Nigerian B2B software agency rates:** $30–$45/hr senior full-stack billable rates (Lemon.io, Arc.dev, Plane) -> $42/hr blended squad rate incl. PM/QA margin.
- **US senior full-stack fully loaded:** $180k–$220k base (BLS + Levels.fyi $258k median TC) + 30–32% BLS ECEC employer benefits/taxes + $5k–$10k tooling = ~$260k/yr cash -> $135/hr (excluding equity).
