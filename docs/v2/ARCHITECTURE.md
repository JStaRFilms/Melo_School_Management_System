# Melo Schools V2 — System Architecture

This document locks the technical boundaries, data invariants, and migration seams for Melo V2. Every decision below was stress-tested against the live codebase by the V2 Architecture Council (see [COUNCIL_SYNTHESIS.md](COUNCIL_SYNTHESIS.md)).

---

## 1. Monorepo & App Topology (Stay at 7 Apps)

Melo remains a single pnpm + Turborepo monorepo with **7 Next.js applications** backed by **1 shared Convex backend**:

| App | Role in V2 | Brand Layer |
| --- | --- | --- |
| `apps/www` | Public marketing site rebuilt around the end-to-end school-to-parent payment story + demo booking | Melo Forest & Cream |
| `apps/admin` | Unified school staff workspace (Proprietor, Principal, Bursar, Admissions, HODs) **plus** isolated standalone layouts for `/gate` and `/ops` | Tenant `primaryColor` + `accentColor` (Forest & Cream fallback) |
| `apps/portal` | Parent & Student portal (role-toggled on shared backend; scalable to tertiary) | Tenant `primaryColor` + `accentColor` |
| `apps/teacher` | Teacher workspace, score entry, Knowledge Hub, curriculum & lesson tooling | Tenant `primaryColor` + `accentColor` |
| `apps/apply` | Public admissions application & fee checkout ("Google Forms alternative") | Tenant `primaryColor` + `accentColor` |
| `apps/sites` | Hosted custom-domain school websites (explicitly published seam) | Tenant published site config |
| `apps/platform` | Super-admin platform control plane | Melo Forest & Cream |

### Workspace Packages

| Package | Responsibility |
| --- | --- |
| `@school/ui` (`packages/ui`) | **NEW — Mandatory V2 design system.** Source-only TypeScript primitives, Forest & Cream + light/dark semantic CSS tokens, Tailwind preset (`tailwind-preset.js`), and accessible semantic status components. Purely presentational — never imports Convex or domain route tables. |
| `@school/shared` (`packages/shared`) | Domain contracts, **single canonical route & capability registry**, theme derivation (`@school/shared/theme`), toast/draft/migration/exam-recording logic, and legacy cross-app feature modules. |
| `@school/convex` (`packages/convex`) | Convex schema, modular V2 schema files, queries, mutations, actions, HTTP webhooks, and scheduled jobs. |
| `@school/auth` (`packages/auth`) | Better Auth client/server helpers and trusted session wiring. |
| `@school/ai` (`packages/ai`) | AI SDK wrappers and usage-metered generation helpers. |

---

## 2. RBAC & Standalone Shell Isolation (`/gate` & `/ops`)

Security guards (`/gate`) and support/inventory staff (`/ops`) sign into `apps/admin`, but **must never mount admin navigation chrome or land on `/admin/dashboard`**.

### Required Hardening (Council-Verified Repo Couplings)
Today in V1:
- `apps/admin/app/page.tsx` rejects `role !== "admin"` to `/sign-in?error=unauthorized`.
- `apps/admin/app/sign-in/page.tsx` hardcodes post-login redirect to `/admin/dashboard`.
- `packages/shared/src/workspace-route-access.ts` checks `legacyRole === "admin"` on non-billing routes.
- `/admin/dashboard` currently has `required: []` in `workspace-capability-matrix.ts`, which would allow a gate account to view dashboard data if admitted to `apps/admin`.

### V2 Contract
1. **Single Route & Capability Registry (`@school/shared`):** Unify `workspace-navigation.ts` and `workspace-capability-matrix.ts` into one registry supporting `workspace: "admin" | "teacher" | "gate" | "ops"`.
2. **Explicit Dashboard Capability:** `/admin/dashboard` MUST require an explicit admin/overview capability (never `required: []`).
3. **Deterministic Post-Sign-In Routing:** Add `resolvePostSignInRoute(access)` so a gate-only account lands directly on `/gate`, an ops-only account lands on `/ops`, and full staff land on their role-appropriate Admin Home.
4. **Layout Separation:** Keep `StaffWorkspace` (sidebar + topbar + `⌘K`) strictly separate from `StandaloneRoleWorkspace` (`/gate` and `/ops` route groups). Route layouts for `/gate` and `/ops` MUST NOT import admin sidebar chrome.
5. **Server-Side Enforcement:** UI hiding is never security. Every Convex query/mutation checks exact capabilities (`gate.scan`, `gate.reveal_contact`, `billing.waiver.request`, `billing.waiver.approve`, etc.) via `ctx.auth.getUserIdentity()`.

---

## 3. Immutable Financial Ledger & Collections Architecture

### Core Guarantee
Financial records must be **court-grade, auditable, and race-safe** across Paystack webhooks, manual bursar entries, offline/bulk sponsor credits, and sibling discounts/waivers.

### Single-Writer Write-Through Contract (Preventing Dual-Source Drift)
Existing V1 tables (`studentInvoices`, `billingPayments`, `paymentAllocations`, `feePlans`) remain live for Portal and Paystack consumers. To prevent balance drift:

1. **Append-Only `ledgerEntries` Table** (in new `packages/convex/schema/v2Finance.ts`):
   - `schoolId: v.id("schools")`
   - `studentId: v.id("students")`
   - `invoiceId: v.optional(v.id("studentInvoices"))` (optional to support unallocated/bulk sponsor credits allocated via `paymentAllocations`)
   - `kind: v.union(v.literal("charge"), v.literal("payment"), v.literal("sponsor_credit"), v.literal("waiver"), v.literal("discount"), v.literal("reversal"), v.literal("adjustment"))`
   - `fundingSource: v.union(v.literal("family"), v.literal("sponsor"), v.literal("grant"), v.literal("loan"), v.literal("waiver"))`
   - `amountMinor: v.number()` — **integer minor units (kobo)**, eliminating float drift (matching `admissionsProductPrices.amountMinor`).
   - `currency: v.string()` (default `"NGN"`)
   - `idempotencyKey: v.string()` — indexed `by_school_and_idempotency_key` (`["schoolId", "idempotencyKey"]`). Convex does not enforce unique constraints automatically, so every writer performs check-then-insert inside a single transactional mutation.
   - `receiptNumber: v.optional(v.string())` — immutable once issued.
   - `reversesEntryId: v.optional(v.id("ledgerEntries"))` — corrections are always compensating reversal entries, **never** in-place edits or deletes.
   - `actorUserId`, `actorRole`, `reason`, `externalReference`, `evidenceAssetId?`, `recordedAt`.
2. **Atomic Write-Through (`postLedgerEntry`):**
   - One internal helper `postLedgerEntry(ctx, ...)` is the **sole writer** for V2 payment/waiver/credit state.
   - Inside the **same Convex mutation**, it appends to `ledgerEntries` AND atomically updates the read-model projection fields on `studentInvoices` (`amountPaid`, `balanceDue`, `waiverAmount`, `discountAmount`, `status`) so Portal, Boss View, and Paystack webhooks never disagree.
3. **Ad-Hoc Itemized Bills (Additive Schema Change):**
   - Widen `studentInvoices.feePlanId` to `v.optional(v.id("feePlans"))` and add `origin: v.optional(v.union(v.literal("fee_plan"), v.literal("adhoc")))`. Existing rows remain 100% valid on copied-data Preview (`expert-giraffe-253`).
4. **Operational Flexibility for Bulk/Offline Sponsorships & Manual Credits:**
   - Proprietors/authorized finance leads can record prepaid/bulk offline sponsorship credits or waivers directly in the portal without forcing a live Paystack round-trip.
   - Bulk sponsor credits exceeding a single invoice's `balanceDue` are stored as sponsor credit balance and distributed across invoices via `paymentAllocations`. Every manual entry requires an immutable `ledgerEntries` record with actor, timestamp, reason, and optional receipt/reference.
5. **Maker-Checker Approvals (`approvalRequests`):**
   - Waivers and non-automatic discounts above school-configured thresholds create an `approvalRequests` row (`pending -> approved | rejected`). Automatic sibling discounts follow explicit school-configured rules and log the rule snapshot on the ledger entry.

---

## 4. Gate Attendance (`/gate`) — Privacy, Break-Glass & Sync Lease

### Server-Enforced Minimal Projection
- Dedicated query `gateRoster` (requires `gate.scan` capability) has **zero access to billing amounts, balances, or sponsor details**.
- Returned row shape: `{ studentId, photoUrl, firstName, className, entryStatus: "cleared" | "hold", lastNameRedacted: true, hasEmergencyContact: boolean }`.
- Security guards see `Cleared` or `Hold — Refer to Accounts` — never naira balances or who sponsors the child.

### Deliberate Break-Glass Reveal (Last Name & Parent Contact)
- Last name and parent contact info are **hidden by default** on `/gate`.
- Revealed only through a **quiet, understated text link or subtle eye icon** (never a prominent primary CTA button) tucked under student details.
- Clicking reveal requires **re-entering the guard's PIN or password**, calls a dedicated `gateRevealSensitiveField` mutation, returns the single requested field ephemerally, and writes an **immutable `auditEvents` record** (`actor`, `studentId`, `fieldRevealed`, `reason?`, `timestamp`) so leadership can always audit *"Why did you view this?"*.

### Search, QR Roadmap & Offline Resilience
- **Phase 2 initial UX:** Instant name / admission-number search with **visual photo confirmation** (face + first name + class).
- **Additive roadmap upgrade:** QR / student ID badge scanning (explicitly tracked in [ROADMAP.md](ROADMAP.md) so the UI and event schema accommodate both manual and QR capture cleanly).
- **Offline Queue & Sync Lease:**
  - Every arrival/departure event carries client-generated `clientEventId` (UUID) + `capturedAt` timestamp + `captureMethod: "search" | "qr"`, persisted in browser **IndexedDB** when offline and replayed idempotently on reconnect.
  - Device cache enforces a **12–24 hour online sync lease** (configurable per school, default `12h` warning / `24h` hard stale banner): if a gate device has not synced with Convex within the lease window, it flags `"Sync required — clearance status may be stale"` so outdated clearance states aren't trusted indefinitely.

---

## 5. Agent Control Seam (`#151`) — Pragmatic Now, MCP-Ready Later

Per unanimous Council feedback, we **avoid** building a premature generic `undoSnapshot` engine in Phase 1 (which is also wrong for financial ledgers that require compensating reversals). Instead, every V2 domain follows **3 lightweight Agent-Ready Rules**:

1. **Pure `preview*` Dry-Run Queries:** Any bulk or high-impact operation (class bill issuance, sibling discount batch, subject deactivation, timetable shift) ships a read-only `preview*` query returning exact affected records, counts, and conflicts (e.g., *"3 teachers already entered scores for Mathematics — migrate or keep?"*).
2. **Explicit Structured Arguments + Idempotency Keys:** Every V2 mutation uses strict Convex `v.*` validators, accepts an `idempotencyKey`, validates RBAC server-side, and writes an `auditEvents` entry.
3. **Explicit Reversal Path:** Financial mutations reverse via `postLedgerEntry({ kind: "reversal", reversesEntryId })`; operational mutations expose a companion revert/archive mutation or approval step (`approvalRequests`).

When Phase 3 introduces the scoped **MCP Server / HTTP API** and in-app AI operator, it wraps these exact `preview*` + `approvalRequests` + idempotent mutations with zero domain rewrites.

---

## 6. Brand, Theme Tokens, Dark Mode & Favicon Hardening

### Two-Tier Branding Model
1. **Melo Brand (`apps/www`, `apps/platform`, default fallback):** Forest & Cream palette:
   - Forest Dark: `#173731`
   - Pine Primary: `#146D59`
   - Lime Accent: `#D5EC7D`
   - Warm Cream Canvas: `#FAF6EB`
2. **School Tenant Branding (`apps/admin`, `apps/portal`, `apps/teacher`, `apps/apply`, `apps/sites`):**
   - Schools supply **only** `primaryColor` and `accentColor`.
   - `@school/shared/theme` derives all `--school-*` tokens (`deriveSchoolTheme(primary, accent, mode)` — now supporting `"light" | "dark"` mode!).
3. **Protected Semantic Tokens (Immutable):**
   - `success` (Paid / Ready), `warning` (Part-paid / Pending), `error` (Unpaid / Urgent), `info`, and `gradeBands` are **never** replaced by tenant brand colors.
   - Status rings and badges pair color with **explicit text labels and accessible border styles** (solid / dashed / dotted) for color-blind clarity.

### Dark Mode Rollout Honesty
- Legacy V1 screens contain ~6,600 hardcoded `slate/gray/white` utility classes.
- **V2 Rule:** Every new or migrated V2 component in `@school/ui` and `apps/*` MUST use semantic surface/text/border tokens (`--melo-bg`, `--melo-surface`, `--melo-surface-subtle`, `--melo-fg`, `--melo-fg-muted`, `--melo-border`) supporting `light | dark | system` via Tailwind `darkMode: "class"`.
- Phase 1 pilot ships in **Light Mode** by default; the user-facing `Light / Dark / System` toggle is enabled once V2 surfaces pass visual QA. Legacy unmigrated screens stay Light Mode until touched.

### Dynamic School Favicon Hardening (Phase 1 Requirement)
In V1 testing, browsers occasionally picked Melo's static default `favicon.ico` / `<link rel="icon">` over a school's custom logo icon. V2 hardens this with:
1. A server-side / metadata-first tenant icon resolver (Next.js App Router dynamic `icon` metadata or tenant-scoped `/api/favicon?school=<slug>&v=<hash>` endpoint) rather than relying solely on late client-side `<link>` DOM mutation.
2. Cache-busting version query (`?v=<assetUpdatedAt>`) whenever a school updates its logo, plus explicit removal/replacement of competing `<link rel="icon">` and `<link rel="shortcut icon">` tags on client tenant switch.
3. No static root `favicon.ico` overriding tenant pages without tenant-aware fallback.

---

## 7. Convex Schema Modularization & Preview Safety

`packages/convex/schema.ts` is ~4,760 lines and a guaranteed merge-conflict hotspot across 5 parallel developers.

1. **Modular V2 Schema Files:** New V2 tables live in domain modules under `packages/convex/schema/` (e.g., `v2Finance.ts`, `v2Gate.ts`, `v2Ops.ts`, `v2Admissions.ts`) and are spread into `packages/convex/schema.ts`.
2. **Additive / Widen-Only Rule (Preview & Prod Safety):** Because `expert-giraffe-253` (Preview) and Production hold live/copied records, **every new field added to an existing table MUST be `v.optional(...)`** until a verified backfill completes. Never make a new field required on an existing populated table.
3. **Staged Indexes on Large Tables:** Any new index on an existing high-row table MUST declare `{ fields: [...], staged: true }` first (see `packages/convex/_generated/ai/guidelines.md`).
4. **Schema Coverage Registry:** Coordinate `packages/convex/schemaCoverageRegistry.json` updates cleanly per PR and never hand-edit generated fingerprints.
