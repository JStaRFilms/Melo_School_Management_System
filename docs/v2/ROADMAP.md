# Melo Schools V2 — Phased Roadmap & Issue Triage

**Horizon:** ~1 month total execution across 3 phases, starting with a **2-week Phase 1 Pilot** proving the core revenue & admin clarity loop with a real pilot school.

---

## Phase 1 — Pilot Foundation & Revenue Clarity (Weeks 1–2)

Goal: Prove Melo's brand promise from first website visit to a bursar/proprietor resolving a parent payment query in one glance, with zero shared-UI chaos.

| Track | Scope | Key Deliverables |
| --- | --- | --- |
| **1A. Brand, Favicon & `apps/www`** | Forest & Cream Melo brand (`#173731`, `#146D59`, `#D5EC7D`, `#FAF6EB`), dynamic school favicon hardening (one tenant-aware icon owner fixing `WorkspaceNavbar.tsx:177` partial link rewrite + logo-less fallback test), focused `apps/www` rebuild | **Phase 1 focus:** one sharp branded payment-story homepage + demo CTA first (saving review/QA bandwidth for end-to-end bursar ↔ parent payment/balance/receipt parity), plus hardened tenant favicon resolver across school apps |
| **1B. Admin Shell, Route Registry & Profiles (`#153`)** | Unify `@school/shared` route/capability registry, adopt `@school/ui` `AppShell` / `DomainNav` / `ContextBar` / `PageHeader` / `StatusBadge` / `MetricCard`, role-adaptive Home Pulse, `⌘K` Global Search, unified Student / Staff / Class 360° Profiles | Zero unregistered routes, equal visual weight for Finance & Academics, Class 360° tabs retaining context |
| **1C. Collections Boss View & Immutable Ledger** | Single-writer `ledgerEntries` (`amountMinor` integer kobo, `(schoolId, idempotencyKey)` index, atomic write-through onto `studentInvoices`), `fundingSource` (`family | sponsor | grant | loan | waiver`), optional `feePlanId` + `origin: "adhoc"` itemized bills, bulk/offline sponsor credit support, `approvalRequests` for sibling discounts/waivers, Boss View + student photo grid | Bursar resolves paid/part-paid/unpaid + sponsor attribution in 1 view; court-grade immutable receipt trail; `preview*` dry-run helpers for batch billing |

*Dark Mode note:* All Phase 1 `@school/ui` components and new/touched V2 pages use dark-mode-ready semantic tokens (`light | dark | system`), while the pilot ships Light Mode by default and enables the toggle after visual QA.

---

## Phase 2 — Gate Operations, Admissions Capacity & Unit Economics (Weeks 3–4)

Goal: Close the physical school-day loop (gate arrival → attendance → parent alert), cap class capacity for revenue forecasting, and answer *"What does it cost to educate one student?"*.

| Track | Scope | Key Deliverables |
| --- | --- | --- |
| **2A. Gate Attendance (`/gate`)** | RBAC-isolated `StandaloneRoleWorkspace` in `apps/admin`, `resolvePostSignInRoute`, `gateRoster` zero-naira projection, fast search + visual photo confirmation, quiet PIN/password break-glass reveal for last name & parent contact + audit log, IndexedDB offline queue (`clientEventId` + `capturedAt`) with 12–24h online sync lease, in-app parent arrival/departure notifications | Security guards only ever see `/gate`; arrival auto-updates attendance register; parent notified in portal. **Explicit additive upgrades tracked here:** QR / ID badge scanner + SMS delivery adapter. |
| **2B. Admissions Seat Capacity & Forecasting** | Class/term capacity limits (`20 of 20`), waitlist enquiry → admissions-confirmed offer flow, term revenue forecast (`capacity × tuition`), wired into existing `apps/apply` + admissions conversion flow | Admissions officer never overfills a class; proprietor sees projected term revenue |
| **2C. Monthly OpEx, Cost-per-Student & Inventory (`/ops`)** | Monthly operating cost tracker (Staff / Facilities / Other ÷ active students = cost/student/month), supplier + quantity + unit price + approval + receipt logging inside RBAC-isolated `/ops` layout | Proprietor sees real unit economics to price tuition rationally; support staff log market purchases cleanly |
| **2D. Dark Mode Toggle Activation** | Visual QA pass across all migrated V2 surfaces (`admin`, `portal`, `teacher`, `www`) | Enable user-facing `Light / Dark / System` toggle |

---

## Phase 3 — Full School Ops, Payroll & Agent Autonomy (Month 2+)

Goal: Cover the remaining "Monday Morning" operational scenarios and plug the AI Agent Control plane onto the clean API seams built in Phases 1–2.

| Track | Scope | Key Deliverables |
| --- | --- | --- |
| **3A. Monday Morning Operations Pack** | Teacher absence & class cover workflow, timetable & calendar management, maintenance/utility vendor directory & history (e.g. generator technician log), bullying/safeguarding incident reporting with explicit owner & escalation trail | Every Monday-morning call has an owner, record, and decision rule |
| **3B. Staff & Bus Driver Payroll** | Start with structured payroll obligations, attendance-linked pay periods, approval trail, and expense ledger feeding Phase 2 OpEx; add external bank/disbursement adapter only after legal/compliance sign-off | Zero "bus driver owed pay" blind spots; auditable payroll records |
| **3C. Agent Control (`#151`) & External MCP** | Expose scoped Convex HTTP/MCP server + in-app school AI operator wired to V2 `preview*` dry-run queries, `approvalRequests`, and idempotent reversible mutations | Authorized admins & personal coding agents safely run batch operations with impact preview, human approval, and full auditability |

---

## Open GitHub Issues — Flexible Triage Map

Open issues remain flexible: if an issue is fixed on `master` as a V1 hotfix, sync `origin/master -> v2` and adapt it to V2 conventions; if addressed directly on `v2`, close/reference it in the V2 PR.

| Bucket | Open Issues | Handling |
| --- | --- | --- |
| **Fold Directly Into V2 Phase 1** | `#153` (Global Search & Profiles), `#163` (RBAC Bulk Report-Card Certification), `#152` (Printing Container) | Build on `@school/ui` + unified route registry on `v2` feature branches |
| **Architectural Seam Now → Phase 3 Delivery** | `#151` (Agent Control) | `preview*` + `approvalRequests` + idempotency seam in Phase 1–2; MCP/Agent UI in Phase 3 |
| **Platform & Observability (V1 or V2)** | `#161` (PostHog error tracking & logging), `#149` (Resend parent onboarding email), `#168` (Synthetic QA for `#162/#164` multi-school identity), `#154` (recent test failures), `#143` (partial report publishing), `#82` (template document import) | Fix on `master` if urgent for live schools (then sync to `v2`), otherwise pull into `v2` cleanly |
| **Deployment / Preview Safety Guardrails (Always Active)** | `#147` (staged index safety), `#113`–`#115` (Preview provider/role/recovery gates), `#100`, `#91`, `#93`–`#95`, `#73` | Enforced continuously via `AGENTS.md`, `PreviewWorkflow.md`, and `melo-v2-guard` |
