# Detailed economic analysis: Four cost scenarios in USD and NGN

**Pricing date:** December 21, 2026 (`usage-model-rates.json` fetched `2026-12-21T16:41:29Z`)  
**Exchange rates (dated Dec 2026):** Official CBN NFEM **₦1,399/USD** (range ₦1,396–1,399); Lagos parallel market **₦1,525/USD** (range ₦1,520–1,530)  
**Primary datasets:** [economics_and_monte_carlo.json](../data/economics_and_monte_carlo.json), [token_accounting_summary.json](../data/token_accounting_summary.json), [Melo_V2_Forensic_Audit_Model.xlsx](../artifacts/Melo_V2_Forensic_Audit_Model.xlsx).

## 1. Accounting boundaries and allocation discipline

- **Time proration:** Elapsed V2 duration is 23.028 calendar days (`23.028 / 30 = 0.7676` of a billing month) `[Directly measured]`.
- **Workstation usage allocation:** Between Nov 29 and Dec 21, Melo V2 represented **70.33% of workstation tokens** and **66.6% of workstation API-equivalent spend** `[Directly measured]`. Shared AI subscriptions and the shared Contabo VPS (`vmi3718003`, 6 vCPU / 12 GiB RAM / 200 GB NVMe) are allocated at **66.6%**; Melo-dedicated cloud (Convex, Vercel, Resend) is allocated at 100% over 23.03 days.
- **Billing receipt limitation:** Bank statements and provider invoices are not stored locally `[Unavailable]`. Scenario A is therefore `[Estimated]` from observed plan tiers (`codex:plus`/`prolite` across 2 Codex accounts, 2 Antigravity accounts, 1 Claude account) and published December 2026 rates.

## 2. Four distinct economic scenarios

### Scenario A: Actual cash expenditure (allocated) `[Estimated]`

| Line item | Monthly base (USD) | Allocation rule | Allocated V2 (USD) | NGN Official | Basis |
|---|---:|---|---:|---:|---|
| 2x Codex accounts (`codex`, `codex_2`) | $200.00 | 23.03/30d x 66.6% | $102.24 | ₦143,040 | Observed `plus` & `prolite` sessions |
| 2x Google AI / Antigravity accounts | $120.00 | 23.03/30d x 66.6% | $61.35 | ₦85,824 | 1x Ultra 5x ($100) + 1x Pro ($20) |
| 1x Claude account (`claudeAgent`) | $20.00 | 23.03/30d x 66.6% | $10.22 | ₦14,304 | Claude Pro ($20/mo; 4 V2 threads) |
| **Subtotal: AI subscriptions** | **$340.00** | **Prorated & shared** | **$173.82** | **₦243,174** | Range: $51.12 low ($100/mo) to $357.85 high ($700/mo) |
| Shared VPS ($10/mo) + Melo Cloud ($60/mo) | $70.00 | VPS 66.6%, Cloud 100% | **$51.17** | **₦71,587** | Contabo VPS 20 + Convex Pro + Vercel Pro + Resend |
| **TOTAL SCENARIO A (MID)** | **$410.00/mo** | **Allocated to Melo V2** | **$224.98** | **₦314,747** | **Parallel FX: ₦343,094** (Low $102.29 / High $409.02) |

### Scenario B: Equivalent commercial API expenditure `[Derived from directly measured logs]`

All **30,752** deduplicated V2 requests (30,719 priced = 99.89%; 33 synthetic `Tools/summaries` unpriced) priced via exact `usagePricing.ts` rules:

| Model | API requests | Total tokens | Cache hit % | List API cost (USD) | NGN Official | Exact prompt cache savings (USD) |
|---|---:|---:|---:|---:|---:|---:|
| `gpt-6.2-sol` | 25,322 | 4,754,017,269 | 95.55% | **$1,293.56** | ₦1,809,686 | $11,775.86 |
| `gemini-4-neon` | 4,265 | 1,067,847,256 | 94.54% | **$384.80** | ₦538,332 | $2,866.51 |
| `gpt-6.3-astra` | 592 | 81,983,351 | 97.26% | **$53.90** | ₦75,407 | $605.23 |
| `claude-opus-5-5` | 223 | 40,746,492 | 94.92% | **$22.00** | ₦30,776 | $146.25 |
| `gpt-6.1-sol` | 154 | 14,930,854 | 94.12% | **$3.49** | ₦4,886 | $26.64 |
| `gpt-6.2-astra` | 139 | 10,018,668 | 86.59% | **$15.34** | ₦21,462 | $65.74 |
| `Tools/summaries` | 33 | 5,679,407 | 0.00% | **$0.00** | ₦0 | $0.00 |
| `gpt-6-astra` | 24 | 2,065,988 | 84.50% | **$5.14** | ₦7,185 | $15.68 |
| **TOTAL V2 CORE** | **30,752** | **5,977,289,285** | **95.28%** | **$1,778.22** | **₦2,487,730** | **$15,501.90** |

- **Parallel FX equivalent:** ₦2,711,786 `[Derived]`. **Overlap sensitivity (incl. Nov 29–Dec 4 V1 maint.):** 32,711 reqs, 6.223B tokens, **$1,846.86** (+3.9%).
- **Prompt caching saved $15,501.90 (89.7%):** Uncached API cost would have been **$17,280.13** (₦24,174,902) `[Hypothetical]`.
- **Subscription arbitrage multiplier:** **$1,778.22 / $173.82 = 10.23x** (`7.90x` against total allocated cash incl. cloud infra) `[Derived / Estimated]`.

### Scenario C: Fully loaded AI development cost `[Derived + Estimated]`

Includes allocated cash + John's 66.8 inferred hours + 120 AI-assisted remaining QA hours scaled by the same hourly rate (+$350 compute):

| John hourly benchmark | John labour (66.8h) | Scenario C1: Achieved (Cash + John) | C1 NGN Official | C1 (Metered API + Infra + John) | Scenario C2: Prod-Ready (Cash + John + 120h QA) | C2 NGN Official |
|---|---:|---:|---:|---:|---:|---:|
| Lagos Mid-Market Founder/Lead ($25/hr) | $1,670 | **$1,895** | ₦2,651,077 | $3,499 | **$5,245** | ₦7,337,727 |
| **Senior Remote Product Engineer ($50/hr)** | $3,340 | ****$3,565**** | ₦4,987,407 | $5,169 | ****$9,915**** | ₦13,871,057 |
| Principal/Staff Tech Lead ($100/hr) | $6,680 | **$6,905** | ₦9,660,067 | $8,509 | **$19,255** | ₦26,937,717 |
| US Venture Founder Opportunity Cost ($150/hr) | $10,020 | **$10,245** | ₦14,332,727 | $11,849 | **$28,595** | ₦40,004,377 |

### Scenario D: External replacement cost & MVS counter-check `[Estimated via correlated 10k Monte Carlo, rho=0.65]`

| Benchmark team | Achieved (w/ John PO, P50) | Achieved (No John PO, P50) | Full Prod-Ready (No John PO, P50) | NGN Official (Prod-Ready) | MVS 62.4% Prod-Ready (w/ John PO, P50) |
|---|---:|---:|---:|---:|---:|
| Small Nigerian Startup Engineering Team (4.0 FTE, $16.5/hr) | $34,367 (20.77w) | $40,172 (24.27w) | **$54,601** (32.99w) | ₦76.4M | $29,211 (17.65w) |
| Well-Funded Nigerian Product Team (6.5 FTE, $28.0/hr) | $59,407 (15.04w) | $69,256 (17.53w) | **$94,027** (23.8w) | ₦131.5M | $50,514 (12.79w) |
| Nigerian Software Development Agency (5.0 FTE, $42.0/hr) | $88,508 (18.5w) | $103,104 (21.55w) | **$140,264** (29.32w) | ₦196.2M | $75,197 (15.72w) |
| US-Based Product Engineering Team (6.0 FTE, $135.0/hr) | $287,540 (15.66w) | $334,577 (18.22w) | **$455,043** (24.78w) | ₦636.6M | $244,229 (13.3w) |

## 3. Sceptical full-cost stress test (counter-hypothesis check)

As detailed in [18_Independent_Sceptical_Review.md](../reports/18_Independent_Sceptical_Review.md), stripping consumer subscription subsidies, adding modest R&D amortization for John's custom Takomi Code / Doop tooling ($2,500–$5,000), and modeling 95–110h founder effort plus 250–350h realistic production hardening narrows the production-ready advantage against a disciplined Lagos startup building only the **Minimum Viable Scope ($29,211)**:
- **Audit Base Case (Scenario C2 @ $50/h, subsidized):** **$9,915** (`2.9x` cheaper than Lagos MVS startup)
- **Sceptical Mid Case (metered API + $2.5k tooling + 95h+250h @ $50/h):** **$22,579** (`1.29x` cheaper than Lagos MVS startup)
- **Sceptical High Case (metered API + $5.0k tooling + 110h+350h @ $75/h):** **$42,997** (`1.47x` more expensive than Lagos MVS startup, though still 1.7x–10.6x cheaper than Nigerian agency / US teams).
