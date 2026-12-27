# Comprehensive technical report: Engineering output, backend, frontend, and architecture

**Audit boundary:** Pre-V2 baseline `6a0cc73415152e7e2289b67ac693a9e2411ad972` (Nov 29, 2026 14:57 WAT) to `origin/v2` `9be35e008d2748286f511b9068e429c23c7f50ce` (Dec 21, 2026 15:34 WAT).  
**Primary datasets:** [git_engineering_output.json](../data/git_engineering_output.json), [codebase_structure_diff.json](../data/codebase_structure_diff.json), [github_prs.json](../data/github_prs.json).

## 1. Exact Git engineering output (separating V2 from PR #200 V1 reconciliation)

A naive `git diff 6a0cc734..origin/v2` reports +164,006 additions and -31,691 deletions (+132,315 net) `[Directly measured]`. That raw number is materially contaminated by **PR #200** (`chore(v2): reconcile 32 master commits`, merge SHA `5e4f6259`), which pulled 32 V1-track master commits (Report Card V1 redesign, Exam Recording Setup, PostHog error tracking, parent email foundations) onto `v2` on December 5, 2026.

Measuring PR #200 in isolation (`git diff ebe5a198..5e4f6259`, i.e., `PR200^1..PR200`) establishes its exact footprint: **+35,582 / -5,206 (net +30,376 across 458 files)** `[Directly measured]`. Subtracting PR #200 yields the true surviving V2 code expansion: **+101,939 net pure-V2 lines** across **176 true V2 non-merge commits** (249 total commits minus 52 merge commits and 21 non-merge reconciled V1 master commits; 0 revert commits) `[Directly measured]`.

| File category | Gross true-V2 add | Gross true-V2 del | Total `baseline..v2` net delta | PR #200 V1 recon net delta | Pure-V2 surviving net delta | Self-rewrite rate (new V2 code) |
|---|---:|---:|---:|---:|---:|---:|
| **`app_source`** | 73,341 | 33,966 | +55,966 | +17,946 | **+38,020** | 13.3% (9,720 LOC) |
| **`test`** | 30,113 | 4,739 | +36,628 | +11,681 | **+24,947** | 5.6%–15.7% |
| **`documentation`** | 38,485 | 1,011 | +37,586 | +137 | **+37,449** | 0.7% |
| **`config_tooling`** | 851 | 152 | +955 | +258 | **+697** | — |
| **`generated`** | 243 | 43 | +226 | +26 | **+200** | — |
| **`lockfile`** | 291 | 0 | +616 | +328 | **+288** | — |
| **`asset`** | 334 | 0 | +334 | +0 | **+334** | — |
| **`other`** | 8 | 4 | +4 | +0 | **+4** | — |
| **TOTAL** | **143,666** | **39,915** | **+132,315** | **+30,376** | **+101,939** | **8.2% overall** |

*Note: Documentation includes the Nov 29 foundation commit (`7d5624f8`) adding architecture blueprints, bundled agent skills, and design explorations (+36,771 lines). Excluding docs, lockfiles, generated files, and assets, pure-V2 surviving code output is **+63,664 net lines** (+38,020 application source, +24,947 tests, +697 config/tooling) `[Derived from directly measured Git diffs]`.*

## 2. Backend and database complexity (`packages/convex`)

Melo's Convex backend expanded dramatically during V2 `[Directly measured from git ls-tree / git show on 6a0cc734 vs 9be35e00]`:

| Backend metric | Baseline (`6a0cc734`) | `origin/v2` (`9be35e00`) | Net delta | % change |
|---|---:|---:|---:|---:|
| Convex tables | 196 | 261 | **+65** (0 removed) | +33.2% |
| Convex indexes | 757 | 942 | **+185** (+146 in `v2*.ts`, +26 in 7 `schema.ts` tables, +13 on existing) | +24.4% |
| Search indexes | 12 | 13 | **+1** (`sponsorProfiles.search_name`) | +8.3% |
| Convex source files | 195 | 300 | **+105** | +53.8% |
| Exported Convex functions | 835 | 1,169 | **+334** (+180 `query`, +87 `mutation`, +33 `internalMutation`, +17 `internalQuery`, +14 `action`, +2 `internalAction`, +1 `httpAction`) | +40.0% |
| Cron jobs (`crons.ts`) | 3 | 6 | **+3** (15m email recovery, 15m scheduled releases, daily 07:15 UTC Paystack settlement sync) | +100.0% |
| HTTP routes (`http.ts`) | 8 | 10 | **+2** (`/webhooks/payment/*`, `/api/v2/agent/class-cover`) | +25.0% |

### Modular schema expansion (17 `packages/convex/schema/v2*.ts` files + 7 `schema.ts` tables)

Sixty-four of the 65 new tables are tenant-scoped via `schoolId` (only `commsProviderUsageDaily` is provider-global):
- **Core Finance & Billing (23 tables):** `v2Finance.ts` (12 tables, 34 indexes), `v2SplitBilling.ts` (6 tables, 17 indexes), `v2BillingEmail.ts` (5 tables, 12 indexes).
- **School Operations & Attendance (22 tables):** `v2Gate.ts` (5 tables), `v2AdmissionsOps.ts` (5 tables), `v2MondayOps.ts` (5 tables), `v2RecurringPayroll.ts` (4 tables), `v2WeeklyTimetable.ts` (3 tables).
- **Academics, Governance & Agent Pilot (13 tables):** `v2Observability.ts` (3), `v2AgentCover.ts` (2), `v2StaffAttendance.ts` (2), `v2Payroll.ts` (1), `v2BulkCertification.ts` (1), `v2MidtermReports.ts` (1), `v2TeacherSignatures.ts` (1), `v2AuditMaintenance.ts` (1), `v2SchoolGovernance.ts` (1).
- **Core `schema.ts` additions (7 tables):** Event-sourced staff/student lifecycle (`staffServiceEvents`, `staffServicePeriods`, `studentEnrollmentEvents`, `studentEnrollmentPeriods`) and durable email transport (`commsCampaigns`, `commsDeliveries`, `commsProviderUsageDaily`).

### High-complexity backend subsystems (genuine systems engineering)

1. **Atomic kobo ledger (`billingLedger.ts`, PR #186).** Single-transaction append-only integer-kobo entries (`amountMinor`) with dual idempotency (`financeOperations` + `(schoolId, idempotencyKey)` payload equality) and cross-channel deduplication `(schoolId, provider, externalSettlementRef)`. Updates `studentInvoices` read models and immutable `auditEvents` atomically; V1 invoices lazily anchor an `opening_balance` entry before accepting mutations.
2. **Mode B split billing and live Paystack settlement sync (`splitBilling.ts` 3,567 LOC, `paystackSettlementSync.ts`, PR #222, #313).** Supports parallel Mode A (school-owned Paystack keys) and Mode B (Melo master key routing to programmatic school subaccounts with exact integer-kobo gross-up and proportional partial-payment slicing). Daily cron batches schools in groups of 25 spaced 5 seconds apart, enforces SHA-256 preview fingerprints on manual sync, fails closed past 20 rows per reference, and isolates deferred refunds/disputes into `pendingSettlementReversals`.
3. **Offline-replay Gate attendance (`gateEvents.ts`, PR #201, #265).** Uses `clientEventId` uniqueness to distinguish exact idempotent replay (`"duplicate"`) from collisions (`"event_id_in_use"`), enforces 12–24h roster lease windows with +60s clock-skew checks, and re-verifies staff capabilities server-side on replay.
4. **Proxy-metered Convex read budgets (`resultReadBudget.ts`, PR #270, #326, #384).** Wraps `ctx.db` in a JavaScript `Proxy` that bans `.filter()`, serializes read accounting, and hard-aborts at 50% of Convex runtime limits (16,000 docs, 2,000 db queries, 8 MiB).

### Backend technical debt and production risks

1. **Schema sprawl and dormant preview modules.** All 7 new V2 product modules default to `false` (`availability: "preview"`). Twenty-four of 65 new tables (37%) belong to unvalidated operational/payroll/agent-cover domains well outside Melo's revenue wedge, yet impose permanent maintenance across `schemaCoverageRegistry.json` (touched 37 times, #1 most-churned file) and `tenantPurgeManifest.ts` (23 touches).
2. **Backend monoliths and polymorphic coupling.** `schema.ts` reached 5,127 LOC; `studentEnrollment.ts` (4,720 LOC, 47 exports), `billing.ts` (4,258 LOC, 40 exports), `splitBilling.ts` (3,567 LOC), and `academicSetup.ts` (3,426 LOC) are dense monoliths. `admissionsOpsRequests.resultId` couples 18 tables across 6 unrelated domains in a single `v.union`.
3. **9 unpromoted `staged: true` indexes.** Nine indexes in `packages/convex/schema.ts` remain `staged: true` on `origin/v2` and must finish backfill and unstaging before production queries depend on them.
4. **V1/V2 shared-backend compatibility tax.** Sharing one Convex deployment between V1 Production and V2 Pilot triggered sharp regressions: legacy Admin certification hash breaks (PR #375), V1 student creation omitting `enrollmentStatus: "active"` causing ₦0 SaaS receivables (Issue #296, PR #301), and `schoolGovernanceRequests` lacking `by_school` breaking demo resets (PR #373).

## 3. Frontend, First Bell design system, and Doop canvas workflow

Across the 7 Next.js apps and 2 shared UI packages, true V2 frontend app-source commits totaled **+43,348 / -29,275 (net +14,073)** `[Directly measured]` — a **5.16x gross churn-to-net ratio** and **67.5% replacement ratio**, after stripping PR #200's +11,227 net V1 frontend lines (which represented 46.4% of naive net frontend app-source growth).

| Surface | True V2 gross app source (+ / -) | True V2 gross tests (+ / -) | V2 tip routes (delta) | V2 tip TSX components (delta) | Unmigrated dark-mode files |
|---|---:|---:|---:|---:|---:|
| **`apps/admin`** | +26,921 / -19,564 | +9,450 / -2,298 | 77 (+18) | 360 (+128) | **34 files (745 raw neutrals)** |
| **`apps/portal`** | +2,464 / -1,168 | +1,107 / -79 | 15 (+1) | 35 (+9) | 5 files (33) |
| **`apps/teacher`** | +1,196 / -1,167 | +555 / -240 | 19 (0) | 67 (+3) | **28 files (806 raw neutrals)** |
| **`apps/platform`** | +3,602 / -3,019 | +758 / -512 | 15 (+1) | 52 (+15) | 7 files (68) |
| **`apps/www`** | +3,661 / -3,128 | **0 / 0** | 6 (0) | 44 (+5) | N/A (brand tokens) |
| **`apps/apply`** | +34 / -3 | +7 / -69 | 10 (0) | 12 (+2) | Non-Tailwind CSS |
| **`apps/sites`** | +8 / -4 | +46 / -144 | 5 (0) | 9 (+1) | Isolated static sites |
| **`packages/ui`** | +2,104 / -267 | +113 / -40 | — | 20 primitives (35 files) | Semantic token source |
| **`packages/shared`** | +3,358 / -955 | +1,013 / -203 | — | — | Theme derivation engine |
| **TOTAL** | **+43,348 / -29,275** | **+13,049 / -3,585** | **147 (+20)** | **579 app TSX (+163)** | **74 files (1,652 matches)** |

### Design craft strengths vs frontend gaps

- **First Bell & `@school/ui` discipline:** Built cleanly greenfield (20 shared primitives averaging 68 LOC each, self-hosted `Manrope` + `IBM Plex Mono`, 3-layer brand/surface/protected-status CSS tokens) and adopted across 194 Admin files, 20 Platform files, 15 Teacher files, and 13 Portal files. Billing print documents (PR #365) use `@school/ui`'s `PrintPreview` enforcing A4 white paper and monochrome ink.
- **Doop design volume (1,473 frames across 57 pages, Dec 3–16):** Roughly 60–65% was high-leverage exploration of complex Nigerian school billing, arrears, transfer, and clearance workflows (237 frames on Billing & Invoices alone). Roughly 35–40% was avoidable rework driven by agent taste mismatches in Doop and a Dec 13 migration blitz (+17,909/-9,777 in one day) followed by 21 late-stage UX audit polish PRs (+16,340/-11,078 churn).
- **Concrete P0/P1 frontend blockers before general release:**
  1. **Dark-mode regression surface:** Because First Bell uses zero `dark:` Tailwind overrides and depends entirely on semantic `ui-*` variables, **62 unmigrated Admin (34) and Teacher (28) files** render broken white slabs in dark mode, including `PaystackReturnClient.tsx` (52 matches), `ClassReleasePanel.tsx` (205), and almost all of Teacher Planning (`QuestionBankWorkspaceScreen.tsx` 181).
  2. **Test blind spots:** `packages/ui` has only **2 test files (73 lines)** covering 20 primitives used across 257 app files, and `apps/www` has **0 tests** on live public traffic.
  3. **Extreme React state monoliths:** `ClassReleasePanel.tsx` (1,952L, 47 hooks), new V2 `StudentsWorkspace.tsx` (1,604L, 110 hooks / 47 `useState` calls), and `billing/page.tsx` (893L, touched 26 times).
  4. **Print inconsistency:** Six report-card print surfaces still use ad-hoc `@media print` rules rather than `PrintPreview`.
