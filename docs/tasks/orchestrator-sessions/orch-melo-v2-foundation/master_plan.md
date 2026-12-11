# Takomi Orchestration Master Plan — Melo Schools V2 (`orch-melo-v2-foundation`)

- **Session ID:** `orch-melo-v2-foundation`
- **Last Synced:** `2026-12-10` (through PR `#220`)
- **Integration Branch Snapshot:** `origin/v2` @ `6dd2b998` (baseline tag: `v2-foundation-v0` @ `7d5624f8`, reconciled with `origin/master` `54c2a551` via PR `#200`)
- **Execution Mode:** Solo-orchestrated by John with parallel specialized AI agents (UI track + parallel backend waves + Doop design thread)
- **Approved Admin UI Reference:** [Doop — Home · First Bell](https://doop.design/c/yDCUiwC-AF?page=7n8BlCdzqZ), [Collections](https://doop.design/c/yDCUiwC-AF?page=tTekpARw1y), [Results & Report Cards](https://doop.design/c/yDCUiwC-AF?page=5-TZNSAc_7), and [People · 360° Profiles](https://doop.design/c/yDCUiwC-AF?page=qpPrqsGuVd) (see [`docs/v2/design-explorations/README.md`](../../../v2/design-explorations/README.md#admin-implementation-handoff))
- **Blueprint:** [`docs/v2/README.md`](../../../v2/README.md)

---

## Integration Status Through PR `#220` (`6dd2b998`)

- **Merged into `v2`:**
  - `bf3116b0` — Council live-code hardening (`@school/ui` workspace deps, token CSS imports, dark-mode `--school-primary-foreground`)
  - **PR `#186` (`65d08bae`)** — `feat(finance): post school payments to an immutable kobo ledger` *(Task `03a` DONE)*
  - **PR `#183` (`d1506637`)** — `feat(admin): unify workspace routes and sign-in permissions` *(Task `02a` DONE)*
  - **PR `#196` (`ebe5a198`)** — `feat(qa): publish reviewed screenshots for PRs` *(Cross-cutting `pnpm qa:evidence` tooling DONE; also merged to `master` as `#197`)*
  - **PR `#200` (`5e4f6259`)** — `chore(v2): reconcile 32 master commits` *(Task `00b` DONE — all `origin/master` commits through `#199` synced into `v2`)*
  - **PR `#203` (`5ea64ba6`)** — `feat(convex): add admissions capacity and operations finance` *(Task `05a` DONE — seat caps, waitlists, kobo OpEx & `/ops` procurement)*
  - **PR `#202` (`418e5ef9`)** — `feat(convex): add Admin search and First Bell queries` *(Task `02c-be` DONE — `#153` search, Home summary & notifications)*
  - **PR `#201` (`dcd5d3d6`)** — `Add Gate attendance and offline replay backend` *(Task `04a` DONE — zero-naira `/gate`, password-verified reveal, offline replay & parent notices)*
  - **PR `#204` (`c1c84ca8`)** — `feat(convex): add V2 class cover, maintenance, and payroll` *(Tasks `06a`, `06b`, `06c` pilot DONE — timetable/cover, maintenance, payroll obligations, proposal-only Agent Class Cover HTTP pilot)*
  - **PR `#205` (`2ba0e704`)** — `feat(convex): add reviewed bulk report-card certification` *(Task `02c-bulk-be` / `#163` backend DONE)*
  - **PR `#206` (`c43a7022`)** — `feat(finance): page complete V2 Collections totals` *(Task `03c-be` DONE)*
  - **PR `#207` (`c4d3a2bd`)** — First Bell workspace, report review, and full-term Collections paging (desktop and mobile QA with 755 synthetic invoices and 4 reviewed PR screenshots). Merged through PR `#209`.
  - **PR `#208` (`41da67f4`)** — Forest & Cream marketing rebuild in `apps/www`.
  - **PR `#209` (`403484a2`)** — First Bell Admin Home and shell, Collections/Billing integration, and Report Cards review and PDF preview.
  - **PR `#210` (`43ff7f3c`)** — Additional synthetic schools in isolated QA.
  - **PR `#211` (`2ab522cc`)** — Admin Admissions seat capacity and waitlist offer review UI.
  - **PR `#212` (`bad64d4d`)** — Admissions waitlist linking and application detail hardening.
  - **PR `#213` (`6f17e4c2`)** — Restored offline QA checks on the V2 base branch.
  - **PR `#214` (`5b3a76c2`)** — Admin record search, scoped 360° profiles, and reviewed bulk report certification.
  - **PR `#215` (`829a7e8c`)** — Server-first dynamic tenant favicons across school-facing apps.
  - **PR `#217` (`6c8fb213`)** — Slice A backend: parent result opens, reminders, score-entry progress, and closeout observability.
  - **PR `#218` (`4c438124`)** — Slice B: First Bell Admin Home observability pulse and school communications health.
  - **PR `#219` (`94047a86`)** — V2 QA runner, click-ripple GIF evidence, and 5xx checks.
  - **PR `#220` (`6dd2b998`)** — Portal records released report opens and surfaces result reminders.
- **Phase 3A backend:** PR `#216` is not in the merge history through `#220`; the timetable and manual cover backend is recorded under `#204`.
- **Active:** Timetable & Manual Cover UI (`feat/v2-timetable-and-cover-ui`), building on the backend from `#204`.
- **Upcoming:** Future Phase 3 Concepts Backend wave; scope and sequencing are not yet recorded here.
- **Phase 2 designs briefed:** `/gate` (`04b`), OpEx, and `/ops` (remaining `05b` work).
- **Aligned Open Issues:** `#184` (Dark mode support across the app → First Bell topbar toggle), `#185` (Configurable report-card authority title).

---

## Skills Registry (Bundled Permanently in `.agents/skills/`)

| Skill | Path | When Used |
| --- | --- | --- |
| `melo-v2-guard` | `.agents/skills/melo-v2-guard/SKILL.md` | **Mandatory** pre-PR & PR compliance audit across every V2 slice |
| `delivery-loops` | `.agents/skills/delivery-loops/SKILL.md` | `sol-loop`, `council`, `full-stop`, `full-send` PR delivery |
| `unslop-gpt-ui` | `.agents/skills/unslop-gpt-ui/SKILL.md` | UI copy hygiene on every user-facing page |
| `frontend-ui` | `.agents/skills/frontend-ui/SKILL.md` | High-craft UI/UX design & implementation (`Home · First Bell`) |
| `convex` | `.agents/skills/convex/SKILL.md` | Convex schema, queries, mutations, actions, tests |
| `engineering-principles` | `.agents/skills/engineering-principles/SKILL.md` | Clean module boundaries, state, and diffs |
| `code-review` | `.agents/skills/code-review/SKILL.md` | Pre-merge standards & spec review |
| `grill-me` | `.agents/skills/grill-me/SKILL.md` | Stress-testing sub-feature requirements before building |
| `sync-docs` | `.agents/skills/sync-docs/SKILL.md` | Keeping `docs/features/` & `docs/v2/` synchronized |
| `takomi` | `.agents/skills/takomi/SKILL.md` | Adding/claiming/expanding orchestration task slices |
| `verify-melo` | `.agents/skills/verify-melo/SKILL.md` | Real browser QA verification & `pnpm qa:evidence` reviewed PR screenshots (PR `#196`) |

---

## Dependency DAG

```text
00_v2_foundation_setup (DONE — v2-foundation-v0 + bf3116b0)
   ├──► 00b_master_to_v2_sync                   (Hygiene — DONE, PR #200)
   ├──► 01_www_forest_cream_rebuild             (Phase 1A — DONE, PR #208; tenant favicons PR #215)
   ├──► 02a_route_registry_and_rbac_foundation  (Phase 1B — DONE, PR #183)
   │       ├──► 02b_admin_calm_home_and_shell   (Phase 1B — DONE, PR #209)
   │       │       ├──► 02c-be_search_home_api  (Phase 1B — DONE, PR #202 + PR #205)
   │       │       └──► 02c_universal_search_ui (Phase 1B — DONE, PR #214)
   │       └──► 04a_gate_attendance_backend     (Phase 2A — DONE, PR #201)
   │               └──► 04b_gate_ui             (Phase 2A — DESIGN BRIEFED)
   └──► 03a_immutable_ledger_backend            (Phase 1C — DONE, PR #186)
           ├──► 03b/03c_collections_ui_paging   (Phase 1C — DONE, PRs #206, #207, #209)
           ├──► 04a_gate_attendance_backend     (Phase 2A — DONE, PR #201)
           └──► 05a_admissions_opex_ops_backend (Phase 2B–2C — DONE, PR #203)
                   └──► 05b_admissions_ops_ui   (Admissions DONE, PRs #211, #212; OpEx/Ops design briefed)
                          │
                          └──► 06a/b/c_ops_payroll_agent_backend (Phase 3 — DONE, PR #204)
                                  ├──► Timetable & Manual Cover UI (Phase 3A — IN PROGRESS)
                                  └──► Remaining Ops, Payroll, Agent UI & Safeguarding (Phase 3 — PENDING)
```

---

## Task Table & Progress Checklist

| # | Slice | Phase | Status | PR / Branch | File |
| --- | --- | --- | --- | --- | --- |
| `00` | V2 Foundation, Council, Docs, Skills & `@school/ui` Scaffold | Foundation | **Done** | `v2-foundation-v0` (`7d5624f8`, `bf3116b0`) | `completed/00_v2_foundation_setup.task.md` |
| `00a` | QA Reviewed PR Screenshot Publisher (`pnpm qa:evidence`) | Cross-Cutting | **Done** | PR `#196` (`ebe5a198`, merged) | *(Tooling — `docs/testing/AgentQa.md`)* |
| `00b` | Controlled `origin/master` → `v2` Reconciliation Sync (32 commits) | Hygiene | **Done** | PR `#200` (`5e4f6259`, merged) | *(Reconciled)* |
| `01` | `apps/www` Forest & Cream Rebuild + Favicon Hardening | Phase 1A | **Done** | PR `#208` (marketing), PR `#215` (tenant favicons) | `pending/01_www_forest_cream_rebuild.task.md` |
| `02a` | Unified Route Registry & Sign-In RBAC Foundation | Phase 1B | **Done** | PR `#183` (`d1506637`, merged) | `pending/02_route_registry_and_admin_shell.task.md` |
| `02b` | Admin First Bell Shell, Role-Adaptive Home & Report Review | Phase 1B | **Done** | PR `#209` | `pending/02_route_registry_and_admin_shell.task.md` |
| `02c-be` | Universal Record Search (`#153`), First Bell Queries & Bulk Certification Backend (`#163`) | Phase 1B | **Done** | PR `#202`, PR `#205` (merged) | `pending/02_route_registry_and_admin_shell.task.md` |
| `02c` | Universal Search UI, 360° Profiles & Bulk Certification UI (`#153`, `#163`) | Phase 1B | **Done** | PR `#214` | `pending/02_route_registry_and_admin_shell.task.md` |
| `03a` | Immutable Financial Ledger Backend & Billing Cutover | Phase 1C | **Done** | PR `#186` (`65d08bae`, merged) | `pending/03_immutable_ledger_and_collections_boss_view.task.md` |
| `03b` / `03c` | Collections Boss View UI + Full-Term Paging (>750 invoices) | Phase 1C | **Done** | PRs `#206`, `#207`, `#209` | `pending/03_immutable_ledger_and_collections_boss_view.task.md` |
| `04a` | Gate Attendance (`/gate`) Backend, Zero-Naira Projection & Break-Glass Audit | Phase 2A | **Done** | PR `#201` (`dcd5d3d6`, merged) | `pending/04_gate_attendance_and_ops_isolation.task.md` |
| `04b` | Gate Attendance (`/gate`) Isolated UI & IndexedDB Offline Lease | Phase 2A | **Design Briefed** | `feat/v2-gate-attendance-ui` | `pending/04_gate_attendance_and_ops_isolation.task.md` |
| `05a` | Admissions Seat Capacity / Waitlists + Monthly OpEx & `/ops` Backend | Phase 2B–2C | **Done** | PR `#203` (`5ea64ba6`, merged) | `pending/05_admissions_capacity_and_opex_inventory.task.md` |
| `05b` | Admissions Capacity, Unit Economics & `/ops` Inventory UI | Phase 2B–2D | **Admissions done; OpEx and `/ops` designs briefed** | PRs `#211`, `#212` (Admissions) | `pending/05_admissions_capacity_and_opex_inventory.task.md` |
| `06a/b/c-be` | Timetable/Cover, Maintenance, Payroll Obligations & Agent Class Cover Pilot Backend | Phase 3 | **Done** | PR `#204` (`c1c84ca8`, merged) | `in-progress/06a_monday_ops_and_payroll_backend.task.md` |
| `06-ui` | Monday Morning Ops, Payroll & Agent Approval UI + Safeguarding | Phase 3 | **Timetable and manual cover in progress; remainder pending** | `feat/v2-timetable-and-cover-ui` | `pending/06_phase3_ops_payroll_and_agent_control.task.md` |

---

## Rollout Dependencies Accumulated So Far (Before Preview / Production Promotion)
1. **From PR `#183` (`02a`):** Deploy the Convex backend returning `authSessionId` before deploying the updated Admin frontend.
2. **From PR `#186` (`03a`):** Reconcile open V1 invoice balances on copied Preview data (`billingReconciliation.ts`) and configure the merchant-specific Paystack webhook before exposing V2 finance screens on Preview/Production.
3. **From PR `#209` (`02b` / `03b` / `03c`):** Complete remaining desktop/phone Report Review, browser print, and multi-role Home visual QA (`verify-melo` + `pnpm qa:evidence`), plus Dark Mode visual QA (`#184`) before enabling the toggle for pilot schools.
4. **From PR `#204` (`06`):** Safeguarding reports remain gated on counsel-approved access/retention policy (`D01_ComplianceControlDossier.md`), and live payroll bank disbursements remain gated on legal/compliance sign-off.

## How Teammates & Agents Expand This Session
1. Move a task file from `pending/` to `in-progress/` on your `feat/v2-<slice>` branch when claiming it.
2. Break large slices into sub-tasks (`02a_...task.md`, `02b_...task.md`) whenever parallelizing cleanly (keep legacy paths intact if feature docs link to them).
3. Move completed task files to `completed/` in the PR that satisfies their Acceptance Criteria, and update this `master_plan.md`.
