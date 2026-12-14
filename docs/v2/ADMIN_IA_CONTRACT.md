# Melo V2 — Admin Information Architecture & UX Contract

This contract synthesizes three independent design explorations ([Claude](design-explorations/claude-admin-shell-concepts.html), [ChatGPT](design-explorations/chatgpt-navigation-lab.html), and [Opus Shell Lab](design-explorations/opus-melo-admin-shell-lab.html)) plus the V2 Architecture Council review.

**Goal:** Deliver clean banking-app clarity (calm hierarchy, instant answers, zero clutter) **without playing favorites** between Finance, Academics/Results, People, Admissions, and Operations — while leaving visual craft and page-by-page polish in **Johanan, Michael, and Justina's** hands.

---

## 1. The 4 Non-Negotiable IA Invariants

1. **Stable Navigation, Adaptive Priorities:** RBAC controls which domains and routes a staff member can access; their role shapes what is prominent on **Home**. The primary navigation map never rearranges itself unpredictably.
2. **Entities Are Connective Tissue:** `Class 360°`, `Student 360°`, `Staff 360°`, and `Family` unify cross-department views so staff don't hunt across unrelated menus to answer *"Did Amaka's mum pay and are her Math scores in?"*.
3. **Home Is for Decisions; Domains Are for Execution:** Home opens to a **Role-Adaptive Pulse + Action Queue** (waivers waiting, missing scores, overdue follow-ups, waitlist offers). Departmental workspaces handle deep execution and browsing.
4. **Context Survives Navigation:** Switching from `Primary 4 · Fees` to `Primary 4 · Results` or `Primary 4 · Attendance` retains the active class/term context without re-selecting it.

---

## 2. The 5 Stable Admin Domains (Plus Home)

The left navigation rail NEVER exceeds 6 top-level items (`Home` + 5 domains). All ~52 existing admin routes map cleanly into these 5 domains via a **single canonical route registry** in `@school/shared`:

| Top-Level Item | Covers (Existing + V2 Routes) | Primary Audience |
| --- | --- | --- |
| **Home** | Role-Adaptive Pulse KPIs + Needs-Attention Action Queue + Recent Handovers | Every admin role (tailored by RBAC) |
| **Finance** | Collections Boss View, Class Fee Grid, Invoices & Ad-hoc Bills, Funding Sources (Family/Sponsor/Grant/Waiver), Discount/Waiver Approvals, Bank Accounts, Settlements, Subscription & Usage | Proprietor, Bursar, Accountant |
| **Academics** | Results Overview, Score Submissions, Bulk Report-Card Certification (`#163`), Release & Backfill, Classes & Arms, Subjects, Sessions & Terms, Knowledge Hub & Curriculum, Attendance Reports, Timetable (Phase 3) | Proprietor, Principal, Head Teacher, HODs |
| **People** | Global Search (`#153`), Unified Student 360° Profiles, Families, Staff & Teacher Profiles, Onboarding/Import, Transfers, Profile Corrections, Archived Records, Safeguarding Cases (Phase 3) | All non-gate admin roles |
| **Admissions** | Intake Overview, Applications, Seat Capacity & Waitlists (Phase 2), 1-Click Onboarding, Retention, School Website (`sites`) Settings | Proprietor, Admissions Officer |
| **Operations** | Roles & Permissions, Audit Log, Multi-Branch / Group Defaults, School Settings & Email Domains, Assets, Monthly OpEx / Cost-per-Student & Inventory (`/ops`, Phase 2), Maintenance Vendors & Payroll (Phase 3) | Proprietor, Admin Lead, Ops Staff |

### Isolated Non-Admin Shells (Same `apps/admin` Deployment, Zero Admin Chrome)
- **`/gate` (Security Guard):** Minimal full-screen check-in/out shell. No admin sidebar, no `⌘K` over school finance, zero naira figures, break-glass PIN/password reveal for last name & parent contact.
- **`/ops` (Inventory / Support Staff):** Focused mobile-first logging shell for market purchases, receipts, and maintenance requests when a user lacks broader admin permissions.

---

## 3. Single Canonical Route Registry (Zero Drift Rule)

Council audit caught that V1 defines route metadata across multiple files (`workspace-navigation.ts`, `workspace-capability-matrix.ts`, `product-modules.ts`).

In V2:
- **Source of truth:** One typed route registry in `@school/shared` maps every route path to:
  - `id`, `path`, `legacyPaths?: string[]` (Next.js redirects so bookmarks never 404)
  - `workspace: "admin" | "teacher" | "gate" | "ops"`
  - `domain: "home" | "finance" | "academics" | "people" | "admissions" | "operations"`
  - `group: string` (3–4 sub-groups rendered on the domain landing/sub-nav)
  - `requiredCapabilities: Capability[]` (never `[]` for `/admin/dashboard`!)
  - `searchKeywords: string[]` (powers `⌘K` Global Search filtered strictly by caller permissions)
  - `entityScope?: "school" | "branch" | "class" | "student" | "staff"`
- **`@school/ui` consumes props only:** `AppShell` and `DomainNav` accept pre-filtered typed nav items — `@school/ui` never imports `@school/shared` route maps or Convex queries.
- **CI Guard:** A unit test verifies every `apps/admin/app/**/page.tsx` has an explicit entry in the registry (failing CI on unregistered orphan routes).

---

## 4. Responsive & Mobile Contract (Nigerian Network Reality)

School staff regularly work on phones and tablets over spotty mobile connections:
- **Bottom Navigation (Mobile `< 640px`):** Maximum **5 destinations** (`Home` + up to 3 role-priority domains + `More` drawer for remaining permitted routes & branch switch).
- **Record Inspector:** Desktop slide-over drawer (`RecordInspector`) becomes a **full-screen sheet** on mobile — never a cramped side strip.
- **No Hover-Only or Keyboard-Only Flows:** `⌘K` Global Search is an accelerator on desktop, with an always-tappable search trigger in `WorkspaceHeader` on touch devices.
- **Accessible Status Signals:** Paid / Part-paid / Unpaid student photo rings and badges combine protected semantic colors with **distinct border styles** (`solid` / `dashed` / `dotted`) and **explicit text labels**.
- **Honest Network States:** Never show a payment confirmation or result publication as succeeded until the Convex mutation confirms.

---

## 5. Design Freedom Boundary (For Johanan, Michael & Justina)

- **You own:** Visual identity refinement on top of Forest & Cream, typography scale, spacing, card design, data visualizations, Banking-grade Collections Boss View, Student Photo Grid polish, and page-by-page prototypes.
- **Start from:** The 4 interactive prototypes in [`design-explorations/`](design-explorations/README.md) — remix freely!
- **Stay inside:** The 4 IA invariants, `@school/ui` shared component reuse, semantic light/dark tokens, and protected status colors. If a design calls for breaking an invariant, challenge it openly and log any agreed change in [DEVIATIONS.md](DEVIATIONS.md).
