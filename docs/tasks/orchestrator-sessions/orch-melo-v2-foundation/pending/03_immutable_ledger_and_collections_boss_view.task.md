# Task 03 — Immutable Financial Ledger & Collections Boss View

## 🔧 Agent Setup (DO THIS FIRST)

### Workflow to Follow
- Read `packages/convex/_generated/ai/guidelines.md`, root `AGENTS.md`, and `docs/v2/ARCHITECTURE.md` (§3, §5, §7).
- Branch off `origin/v2` as `feat/v2-collections-boss-view-and-ledger`.

### Required Skills (Read from `.agents/skills/`)
| Skill | Why |
| --- | --- |
| `.agents/skills/convex/SKILL.md` | Schema, indexes, transactions, `convex-test` |
| `.agents/skills/engineering-principles/SKILL.md` | Single-writer invariant, integer minor units, idempotency |
| `.agents/skills/frontend-ui/SKILL.md` | Banking-grade Collections Boss View + accessible Student Status Grid |
| `.agents/skills/melo-v2-guard/SKILL.md` | Mandatory pre-PR compliance audit |
| `.agents/skills/verify-melo/SKILL.md` | End-to-end bursar & parent balance verification |

---

## Objective
1. **Modular V2 Finance Schema (`packages/convex/schema/v2Finance.ts`):**
   - Add append-only `ledgerEntries` (`schoolId`, `studentId`, `invoiceId?`, `kind`, `fundingSource: family | sponsor | grant | loan | waiver`, integer `amountMinor`, `idempotencyKey`, `receiptNumber?`, `reversesEntryId?`, actor, reason, reference, evidence). Index `by_school_and_idempotency_key`.
   - Add `approvalRequests` table for maker-checker waiver & sibling discount approvals bound to exact target arguments + record version/hash and consumed atomically on post.
   - Additively widen `studentInvoices.feePlanId` to `v.optional(v.id("feePlans"))`, add `origin: v.optional(v.union(v.literal("fee_plan"), v.literal("adhoc")))`, and widen invoice return validators + fee-plan summaries accordingly. Model unallocated/bulk sponsor credits cleanly via ledger-backed `sponsorCredits` (or optional `billingPayments.invoiceId`, since `schema.ts:2926` currently requires `invoiceId`). Keep all new fields on existing tables `v.optional(...)`.
2. **Authoritative Single-Writer Cutover (`postLedgerEntry`):**
   - Cut over legacy `createPaymentAndAllocation` (`billing.ts:1080`) and all settlement writers (manual payments, offline/bulk sponsor credits, approved waivers/discounts, reversals, Paystack webhooks) into `postLedgerEntry` — zero parallel balance writers. Add a single canonical `nairaToMinor` / `minorToNaira` conversion helper in `billingShared.ts` (avoiding 100× or rounding drift between integer kobo `ledgerEntries` and legacy major-unit Naira fields on `studentInvoices`/`billingPayments`). Enforce both `(schoolId, idempotencyKey)` and canonical settlement identity `(schoolId, provider, externalSettlementRef)` + unmatched-transfer reconciliation, plus explicit opening-balance reconciliation for open V1 invoices.
   - Add pure `preview*` dry-run queries for ad-hoc class bill issuance and sibling discount batches (Agent Control `#151` seam).
3. **Collections Boss View & Student Photo Grid UI:**
   - Build the school-wide expected / collected / unpaid overview, per-class progress bars, funding-source breakdown (Family vs Sponsor vs Grant vs Waiver), and the class Student Photo Grid (green solid = Paid, amber dashed = Part-paid, red dotted = Unpaid, always with text labels).
   - Extract reusable `StatusGrid` and `RecordInspector` components into `@school/ui` so bursars resolve queries and record documented manual/bulk sponsor credits in one view.

## Acceptance Criteria
- [ ] All money writes go through `postLedgerEntry` in integer minor units (`amountMinor`); duplicate `idempotencyKey` replays are no-ops; corrections create reversal entries (never mutating posted receipts).
- [ ] Ad-hoc itemized bills work without a `feePlanId`; bulk prepaid sponsor credits allocate across invoices cleanly with documented actor/reason/reference.
- [ ] Portal & Boss View show identical balances and distinguish sponsor payments from fee waivers.
- [ ] Unit/integration `convex-test` suite covers webhook vs manual concurrency, sponsor credit allocation, waiver maker-checker approval, and reversal math.
- [ ] `melo-v2-guard` passes with zero widen-only or semantic-token violations.
