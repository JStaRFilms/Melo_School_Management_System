---
name: melo-v2-guard
description: Mandatory Melo V2 compliance, architecture, and PR audit guard. Use before opening any PR into `v2` or when reviewing a teammate's PR to verify strict adherence to AGENTS.md, `@school/ui` shared-component reuse, cross-app references, dark-mode-ready semantic tokens, Convex widen-only schema safety, RBAC/Gate privacy boundaries, Agent/MCP seams, and the Deviation Log.
author: J StaR Films / Melo V2 Foundation
version: 1.0.0
---

# Melo V2 Guard (Strict Compliance & PR Auditor)

Coding agents sometimes drift from `AGENTS.md` under long contexts. **This skill exists as an independent enforcement gate** run both **before opening a PR** and **during PR review** on branch `v2`.

Treat every applicable check below as a hard gate. A scoped exception requires explicit authority and a record in the PR as described in `docs/v2/DEVIATIONS.md`. Protected actions and checks cannot be waived here.

---

## Audit Procedure

1. **Inspect the exact diff** against `origin/v2` (or target base):
   ```bash
   git diff --stat origin/v2...HEAD
   git diff origin/v2...HEAD
   ```
2. **Run automated baseline checks** on touched workspaces:
   - `git diff --check`
   - `node scripts/audit-theme-colors.mjs` (for any touched school-facing UI files)
   - `pnpm --filter @school/ui typecheck && pnpm --filter @school/ui test` (if `packages/ui` or consumers changed)
   - Affected package/app `typecheck`, `test`, and `lint`
3. **Select the audit depth from the exact diff, including indirect effects.** Lite is for changes of at most 150 added/deleted lines with no schema, ledger/payment, auth/RBAC, Gate/Ops privacy, shared package/contract, high-impact mutation, telemetry, or deployment changes. Check gates 8–10 (including observability) and any other relevant gate, such as UI reuse or tokens. Otherwise use Full: check gates 8–10 plus every affected domain gate, including affected consumers. When unsure, use Full. Mark unrelated gates `N/A`; neither tier waives an applicable control. Cite exact `file:line` evidence for every finding.
4. **Preserve the review gate.** Normally stop after an initial local review and one focused recheck. Escalate unresolved blockers under Tier B in `AGENTS.md`; keep the verdict `BLOCKED` and do not merge. Keep existing PR evidence and applicable CI, human, and bot reviews.

---

## The 10-Point Melo V2 Compliance Matrix

### Gate 1 — Shared UI Reuse (`@school/ui`) & Anti-Duplication
- Did the PR create one-off local copies of buttons, cards, status badges, metric cards, headers, drawers, tables, or shells inside a single `apps/*` folder instead of reusing or extending `@school/ui` (`packages/ui`)?
- Did the author cross-check references across **all 7 apps** (`admin`, `portal`, `teacher`, `apply`, `sites`, `platform`, `www`) when changing a shared component, prop, token, or domain helper?
- Does `@school/ui` stay purely presentational (zero Convex imports, zero domain route tables)?

### Gate 2 — Theme Tokens, Dark-Mode Readiness & Semantic Color Protection
- Do all new or modified V2 components use semantic tokens (`--melo-*` / `--school-*`), import `@school/ui/tokens.css` in the consuming layout, and support `dark:` / `darkMode: "class"` cleanly (no new hardcoded light-only `bg-white`, `bg-slate-50`, `text-slate-900`, or raw hex surfaces on V2 surfaces)?
- Are **protected semantic status colors** (`success`/Paid, `warning`/Part-paid, `error`/Unpaid, `info`, `gradeBands`) kept strictly separate from school tenant branding (`primaryColor` / `accentColor`)?
- Do status rings/badges include **text labels + accessible border patterns** (`solid` / `dashed` / `dotted`), never relying on color alone?
- Did `node scripts/audit-theme-colors.mjs` classify any direct colors cleanly?
- If touching favicons or app metadata: does one tenant-aware icon owner replace/remove all competing static `<link rel="icon">` tags and handle switching to a school without a custom logo?

### Gate 3 — Admin IA & Canonical Route Registry
- Are all new or moved `apps/admin` routes registered in the **single canonical route registry** in `@school/shared` (never introducing a duplicate nav array or hardcoding sidebar links in a page)?
- Does the Admin rail stay within `Home` + the **5 stable domains** (`Finance`, `Academics`, `People`, `Admissions`, `Operations`)?
- Does `/admin/dashboard` require an explicit capability (never `required: []`)?
- Are moved legacy paths protected by redirects so bookmarks don't 404?
- On mobile (`< 640px`), does navigation stay ≤ 5 bottom items + `More`, with drawers becoming full-screen sheets and zero hover-only/keyboard-only blockers?

### Gate 4 — Convex Schema Safety (Preview `expert-giraffe-253` & Prod Protection)
- Did the author read and follow `packages/convex/_generated/ai/guidelines.md`?
- **Widen-only rule:** Is EVERY new field added to an existing populated Convex table wrapped in `v.optional(...)`? (Any non-optional new field on an existing table is an **AUTOMATIC BLOCKER**.)
- **Staged indexes:** Does any new index on an existing high-row table start with `{ fields: [...], staged: true }`?
- **Modular V2 schemas:** Are new V2 tables placed in modular `packages/convex/schema/v2*.ts` files rather than bloating `packages/convex/schema.ts` inline?
- Are all queries bounded (`.take()` / `.paginate()`, no `.collect().length`, no `Date.now()` inside queries, proper `.withIndex()`) and all internal functions marked `internalQuery`/`internalMutation`/`internalAction`?

### Gate 5 — Financial Ledger Integrity (If Touching Billing/Payments/Waivers)
- Do **all** money writes (including legacy `createPaymentAndAllocation` and Paystack webhooks) flow through the single authoritative atomic write-through writer (`postLedgerEntry`) using **integer minor units (`amountMinor` kobo)**?
- Are both `(schoolId, idempotencyKey)` and canonical settlement identity `(schoolId, provider, externalSettlementRef)` enforced transactionally to prevent webhook vs manual duplicate posting?
- Are posted receipts immutable (corrections via compensating reversal entries `reversesEntryId`, never editing/deleting posted payments)?
- Does every payment/credit/waiver carry explicit `fundingSource` (`family | sponsor | grant | loan | waiver`), actor, timestamp, and reason?
- Are ad-hoc bills supported across schema AND return validators/summaries (`feePlanId` optional), bulk offline sponsor credits modeled cleanly without requiring `billingPayments.invoiceId`, and `approvalRequests` bound to exact arguments + record version and consumed atomically on post?

### Gate 6 — RBAC & Gate/Ops Privacy Isolation (If Touching Auth, RBAC, `/gate`, or `/ops`)
- Is authorization derived strictly server-side from `ctx.auth.getUserIdentity()` (never trusting client-passed `userId` or role props), with **no unmanaged-legacy bypass** for standalone routes?
- Does `/gate` (and `/ops`) use an isolated `StandaloneRoleWorkspace` layout with **zero admin sidebar chrome**, deterministic `resolvePostSignInRoute`, and authorized sign-in callbacks?
- Does `gateRoster` project **zero naira amounts, zero invoice balances, and zero sponsor details**?
- Are redacted last name & parent contact on `/gate` **online-only**, placed behind a **quiet, understated link/eye icon** (never an inviting primary CTA button), gated by **PIN/password re-entry**, and logged to `auditEvents`?
- Is the gate IndexedDB cache scoped to `(schoolId, branchId, sessionId, deviceId)`, suppressing clearance on lease expiry (12–24h), purging on sign-out/branch switch/revocation, and rechecking current membership/capability on offline replay?

### Gate 7 — Agent Control & MCP Seam Readiness (`#151`)
- Do new bulk or high-impact mutations expose a clean server-side `preview*` dry-run query?
- Do mutations accept strict `v.*` structured args + `idempotencyKey` and write an `auditEvents` trail (with explicit reversal or `approvalRequests` where appropriate)?

### Gate 8 — UI Copy and Observability (`unslop-gpt-ui`)
- Is user-facing copy free of developer jargon, internal schema names, placeholder filler, or unsupported claims?
- Are loading, empty, error, denied, and offline states honest (never displaying a payment or result publication as confirmed before the server confirms)?
- Does runtime error reporting use `@school/observability/*` only, with the appropriate runtime entry point, reviewed static messages, allowlisted labels, and no PII or raw payloads? Check route boundaries and caught Convex failures as specified in `AGENTS.md`.

### Gate 9 — Branching, Secrets & Scope Discipline
- Is the PR targeting `v2` (not `master` or `preview`) from a scoped feature, fix or operations branch?
- Are `.env.local`, `.env.infisical.local`, rollback archives, and real secrets completely absent from `git status` and the diff?
- No unrelated formatting churn or silent edits to `_w/preview-env` or Production configs? For any release or QA operation, were exact target, applicable authority, and deployment safeguards verified? Synthetic QA approval does not transfer to copied-data Preview, Pilot, normal development, or Production.

### Gate 10 — Autonomous Pushback & Deviation Log (`docs/v2/DEVIATIONS.md`)
- Does the PR record the approved exception, rule, owner decision, scope, risk, temporary mitigation and follow-up? Cite a `DEV-XXX` entry only when referring to a historical exception.
- An unapproved or undocumented exception **fails** the guard.

---

## Output Format (Required)

Always end your audit with this compact verdict table:

```markdown
## Melo V2 Guard Audit

**Verdict:** `PASS` | `PASS WITH LOGGED DEVIATIONS` | `BLOCKED`
**Target:** `<branch>` → `v2`

| Gate | Status | Notes / File:Line |
| --- | --- | --- |
| 1. Shared UI & Cross-App Refs | PASS / FAIL / N/A | ... |
| 2. Tokens, Dark-Mode & Semantics | PASS / FAIL / N/A | ... |
| 3. Admin IA & Route Registry | PASS / FAIL / N/A | ... |
| 4. Convex Schema Safety | PASS / FAIL / N/A | ... |
| 5. Financial Ledger Integrity | PASS / FAIL / N/A | ... |
| 6. RBAC & Gate/Ops Privacy | PASS / FAIL / N/A | ... |
| 7. Agent/MCP Seam Readiness | PASS / FAIL / N/A | ... |
| 8. UI Copy & Honest States | PASS / FAIL / N/A | ... |
| 9. Git, Secrets & Scope | PASS / FAIL / N/A | ... |
| 10. Exceptions approved and recorded | PASS / FAIL / N/A | PR section or historical `DEV-XXX` |

### Blocking Findings (Fix Before Merge)
- ...

### Logged Deviations to Review
- ...
```
