# Defect, rework, and local code review effectiveness analysis

**Primary datasets:** [local_reviews_v2.csv](../data/local_reviews_v2.csv), [human_and_reviews_analysis.json](../data/human_and_reviews_analysis.json), [github_prs.json](../data/github_prs.json), [git_engineering_output.json](../data/git_engineering_output.json).

## 1. Local pre-PR code review effectiveness (`sol-loop` and audits)

Auditing all 117 raw review-keyword threads in `local_reviews_v2.csv` removed 14 non-review shipping/fix threads, establishing **103 genuine local review, audit, and council threads** consuming **7.19 agent-hours (3.84% of all V2 run time)** `[Directly measured]`:
- **87 dedicated code-review passes** across **38 distinct review targets**:
  - **Round-1 blocker/changes rate: 86.8% (33 of 38 targets)** caught real bugs before merge `[Directly measured]`.
  - **Round-1 clean pass rate: 13.2% (5 of 38 targets)**, all small/tightly scoped changes (e.g., 3-line index prereq `#231`, 1-line import fix `#233`).
  - **22 multi-round chains** (11 reached R2, 8 reached R3, 1 reached R4, 4 reached R5; Mode B Split Billing `#222` required 9 total review passes across two loops).
- **11 dedicated audits / preflight holds:** 100% (11/11) produced actionable fixes or deploy holds — including the Dec 13 parallel domain security audits fixing **12 confirmed defects locally** (`#269–#272`) and the Dec 11 Production Pilot Preflight **HOLD** blocking premature full-production cutover `[Directly measured]`.
- **5 Architecture Council threads (Nov 29):** Claude Opus 5.5 (`6/10`) caught the append-only ledger second-source-of-truth hazard on Day 1 before a line of finance code was written.

### High-severity defects stopped locally before PR merge `[Directly measured]`
1. **Paystack test-vs-live ledger corruption (`#186` R1–R5):** Signed Paystack test charge could reduce a live school invoice (`billingWebhooks.ts:158`), plus receipt-alias replay vector (`S12`).
2. **Parent/student privilege escalation (`#205`):** `bulkReportCertification.ts:34` checked `publish_final` without requiring a staff role, allowing non-staff accounts to trigger bulk certification.
3. **Branch-admin escalation (`#334`):** Delegated permission manager could promote an unmanaged teacher to full branch admin (`adminLeadership.ts:347`).
4. **Bearer-token survival (`#204`):** Agent cover bearer credentials survived issuer promotion to platform admin (`agentCoverCredentials.ts:40`).
5. **Email queue race (`Dec 4` `commsQueue.ts`):** Delayed drains could cancel newer email campaigns without revision fencing.

### Downstream impact on GitHub Kilo bot defect density `[Derived from directly measured PRs]`

| `base=v2` PR cohort (excl. `#200`, n=125) | PRs | Avg LOC added/PR | Kilo inline comments | Comments / kLOC added | Median cycle time |
|---|---:|---:|---:|---:|---:|
| **Documented local Sol-reviewed** | 29 | 1,517 | 40 | **0.91 / kLOC** | 12.8 min |
| **No logged local Sol-review thread** | 96 | 603 | 110 | **1.90 / kLOC** | 9.4 min |

Local `sol-loop` reviews were aimed at slices **2.5x larger and higher-risk**, yet reduced size-normalized downstream Kilo defect density by **52.1%** (`0.91` vs `1.90` comments/kLOC) at only 2.78% of agent runtime for Round 1. *Methodological caveat (per Independent Sceptical Review): because local `sol-loop` review was selectively applied to larger PRs (1,517 vs 603 LOC avg), and automated bot reviewers naturally exhibit lower comments-per-kLOC saturation on larger diffs, the -52.1% density drop is observational rather than a randomized causal effect.*

## 2. The "merge-before-review" failure mode (GitHub Kilo bot)

Across all 167 merged V2 PRs, Kilo bot posted 149 general summary comments and **227 inline code-review comments** across 54 PRs `[Directly measured]`. However:
- **Median PR cycle time was 4.8 minutes** (`50.9%` of PRs merged in `<= 5 minutes`; `71.3%` in `<= 15 minutes`) `[Directly measured]`.
- **57.7% (131 of 227) of Kilo inline comments landed on PRs merged in `<= 5 minutes`** (107 on PRs merged in `<= 2 minutes`) with **zero (`0`) inline responses** `[Directly measured]`.
- **Consequence:** Unread bot findings piled up across PRs `#190–#321`, forcing a dedicated Dec 15 forensic audit (`Audit Merged V2 PR Missed Review Comments`) that confirmed **7 genuine P1 product defects** patched in **PR #353** `[Directly measured]`.

## 3. Complete PR defect vs iteration taxonomy (167 merged V2 PRs) `[Derived from 100% PR audit]`

Separating **39 branch-promotion/reconciliation PRs** (23.4% of 167; 4 were emergency hotfix promotions `#360, #361, #368, #376`), the **128 genuine engineering PRs** divide cleanly:

| Category | PRs | % of 128 Eng PRs | Gross PR churn (+ / -) | Key examples |
|---|---:|---:|---:|---|
| **Core features, redesign, perf & QA infra** | **80** | **62.5%** | +91,881 / -30,418 | `#183, #186, #209, #222, #273–#277, #323, #364, #387` |
| **Avoidable engineering mistakes / regressions** | **19** | **14.8%** | +4,269 / -1,056 | `#238` (Portal crash), `#269–#272/#278` (security/audit), `#301` (P0: 0 billable students `#296`), `#353` (7 P1 review-debt bugs), `#373` (schema/reset), `#375` (legacy cert compat) |
| **Legitimate product iteration / pilot UX** | **16** | **12.5%** | +9,412 / -5,643 | `#247, #300, #302, #314, #335–#336, #344–#345, #350, #372, #388, #389` |
| **Environment / build / tooling / deploy fixes** | **10** | **7.8%** | +1,215 / -541 | `#213, #231, #233, #307/#318/#356` (Vercel limits), `#359` (ES2017 BigInt), `#367` (SSR class redirect), `#380` (TS mock type) |
| **Test churn / brittle test pruning** | **3** | **2.3%** | +103 / -2,098 | `#258` (-114), `#324` (-495), `#385` (-1,489) |

## 4. Code churn hotspots and rework root causes

Zero git reverts occurred across 249 commits (`0/249`) `[Directly measured]`. Pure-V2 `app_source` self-rewrite rate was **13.3%** (`9,720` rewritten out of `73,341` gross added lines) `[Derived]`. Churn concentrated in three predictable architectural hotspots:
1. **Billing & Mode B monoliths:** `splitBilling.ts` (18 commits, 23.8% rewrite rate), `SplitRoutingAndReceivables.tsx` (8 commits, **88.9% rewrite rate** across `#222 -> #255 -> #311`), `billing.ts` (27 commits), `billing/page.tsx` (26 commits).
2. **Centralized schema manifests:** `schemaCoverageRegistry.json` (**37 commits, #1 most-touched file**), `schema.ts` (27), `tenantPurgeManifest.ts` (23), `seed.ts` (21). Every new table forced coordinated edits across 4–5 centralized files.
3. **Stacked Admin shell refactors:** `workspace-route-registry.ts` (19), `PortalWorkspaceContent.tsx` (16), `AdminWorkspaceFrame.tsx` (14), `StaffWorkspace.tsx` (14), plus the Dec 13 UI blitz followed by 21 UX polish PRs (+16,340/-11,078 churn).
