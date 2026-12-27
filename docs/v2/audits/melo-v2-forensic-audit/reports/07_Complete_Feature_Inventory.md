# Complete feature inventory and 10-stage readiness audit

**Scope:** All **167 of 167 merged V2 PRs** (Dec 4 – Dec 21, 2026) partitioned into **21 mutually exclusive modules (M01–M21)** with zero PRs omitted and zero PRs double-counted `[Directly measured]`.  
**Primary datasets:** [github_prs.json](../data/github_prs.json), [github_v2_prs.csv](../data/github_v2_prs.csv), [codebase_structure_diff.json](../data/codebase_structure_diff.json).

## 1. Strict 10-stage readiness rules (do not conflate merge with production proof)

1. `Proposed` -> 2. `Designed` -> 3. `Implemented` -> 4. `Independently reviewed` -> 5. `Automatically tested` -> 6. `Browser verified` -> 7. `Integration verified` -> 8. `Pilot deployed` -> 9. `Production deployed` -> 10. `Production proven`.

**Four verified deployment and QA realities govern this table:**
- **`origin/pilot` (`cfc7a52f`) and `origin/preview` (`61d98055`)** match `origin/v2` (`9be35e00`) via Dec 21 PRs `#390/#391`, both merged with `[skip vercel]`. Starting Dec 14 (`#307–#310`), Vercel deploys require manual `workflow_dispatch`, and Convex never auto-deploys on Git merge.
- **`origin/master` (`a48808d9`)** already contains V2 ancestry through `#359` (`d33de882`) plus selective backend promotion `#379` (Dec 17); **18 commits** (`#363–#374`, `#383–#389`) remain ahead of `master`.
- **Dark-launch gating:** All **7 new V2 product modules** (`collectionsV2`, `bulkCertification`, `admissionsCapacity`, `gateAttendance`, `opsFinance`, `mondayOps`, `payroll`) default to **`false`** (`availability: "preview"`) and are server-enforced via `requireSchoolModule()` (`#221`).
- **Formal browser QA waivers (`docs/v2/DEVIATIONS.md`):** `DEV-002` explicitly deferred `verify-melo` browser QA across 17+ feature slices; `DEV-003` shipped the Dec 17 Pilot UI bundle (`#381`) before agent browser verification; `DEV-004` flipped guardian billing emails to opt-out (`#386`) without browser QA.

**Bottom line:** **0 of 21 modules are Stage 10 (`Production proven`)**. Under strict sequential gating, **16 of 21 cap at Stage 5 (`Automatically tested`)** `[Directly measured]`.

## 2. Master 21-module inventory (167 / 167 PRs reconciled)

| ID | Feature module | PRs | Exact PR numbers | Strict verified stage | Branch / flag state | Remaining production work | Est. human hrs |
|---|---|---:|---|---|---|---|---:|
| **M01** | First Bell Design System, `@school/ui` & Workspace Shell | 18 | `#183, #209, #254, #263, #267, #273, #274, #275, #277, #286, #302, #314, #336, #344, #363, #364, #367, #383` | **Stage 5** *(partial 6 on core shells)* | 14 in `master`; 4 `pilot`/`preview` only (`DEV-002/003`) | Migrate 62 Admin/Teacher dark-mode files; add `@school/ui` tests (currently 2 files); run Pilot browser QA | 220–300h |
| **M02** | Immutable Kobo Finance Ledger & Payment Integrity | 6 | `#186, #238, #247, #272, #352, #355` | **Stage 5** | All 6 in `master`, `pilot`, `preview` | Simultaneous webhook + manual payment concurrency soak; V1 invoice balance reconciliation audit | 110–150h |
| **M03** | Billing, Multi-Class Runs, One-Offs, Waivers & Sponsors | 14 | `#249, #260, #262, #266, #268, #279, #281, #327, #328, #330, #369, #371, #374, #388` | **Stage 5** | 10 in `master`; `#371` backend via `#379`; 3 `pilot` only | Execute deferred `DEV-002` browser QA (waivers, sponsors, transfer-fill, one-off, multi-class resume) | 260–340h |
| **M04** | Collections Boss View, Paging & Oldest-First Checkout | 9 | `#206, #207, #251, #300, #303, #312, #325, #341, #346` | **Stage 5** | All 9 in `master` (`collectionsV2` OFF; Portal active) | Real browser Paystack return/redirect QA (signed-out callback, dark mode); >2,000-student paging load test | 150–200h |
| **M05** | Mode B Split Billing, Paystack Subaccounts & Settlement Sync | 11 | `#222, #231, #255, #257, #278, #301, #311, #313, #340, #350, #372` | **Stage 5** | 10 in `master`; `#372` `pilot` only | Live/test Paystack subaccount split + webhook + settlement sync E2E; resolve ₦2,000 vs ₦1,000 pricing mismatch | 220–300h |
| **M06** | Billing Emails, Notice Reviews & Guardian Opt-Out Prefs | 2 | `#248, #386` | **Stage 5** | `#248` in `master`; `#386` (`DEV-004`) `pilot` only | Run `ParentEmailNotifications.md` browser QA; verify Resend DKIM/quota alerts; review `DEV-004` opt-out policy | 70–95h |
| **M07** | Gate Attendance, Offline IndexedDB Replay & Clearance | 4 | `#201, #256, #265, #335` | **Stage 5** | All 4 in `master`, **flag OFF** (`gateAttendance`) | Physical mobile airplane-mode IndexedDB replay QA, clock-skew test, break-glass password check | 140–190h |
| **M08** | Admissions Seat Capacity, Waitlists & Forecasting | 4 | `#203, #211, #212, #271` | **Stage 5** | All 4 in `master`, **flag OFF** (`admissionsCapacity`) | E2E `apps/apply` to Admin capacity cap & waitlist offer QA; last-seat concurrency test | 80–110h |
| **M09** | Monday Ops: Timetables, Staff Attendance & Auto-Cover | 4 | `#224, #225, #227, #233` | **Stage 5** | All 4 in `master`, **flag OFF** (`mondayOps`) | Browser QA (`DEV-002` Wave 3B); safeguarding/incident workflow from original roadmap unbuilt | 130–175h |
| **M10** | Agent Control Pilot (Class Cover HTTP API `#151`) | 2 | `#204, #264` | **Stage 5** | Both in `master`, **flag OFF** (`mondayOps` + pilot) | External HTTP client integration & bearer-token pentest; full MCP server deferred beyond V2 | 75–105h |
| **M11** | Operating Costs (OpEx `/ops`), Maintenance & Payroll | 2 | `#259, #261` | **Stage 5** | Both in `master`, **flag OFF** (`opsFinance`/`payroll`) | Browser QA (`DEV-002` Task 05b/Wave 3A); no automated bank payroll disbursement rail | 120–160h |
| **M12** | Parent Result Opens, Reminders, Bulk Cert, Signatures & Midterm | 11 | `#205, #217, #220, #223, #276, #280, #347, #351, #375, #376, #380` | **Stage 5** *(partial 6 legacy)* | All 11 in `master` (`bulkCertification` OFF) | Browser QA for bulk cert, midterm CA print, teacher signature A4 rendering; HOD cert `#282` still open | 160–220h |
| **M13** | Admin Search (`⌘K`), Home Pulse, 360 Profiles & Student Editor | 6 | `#202, #214, #218, #337, #387, #389` | **Stage 5** | 4 in `master`; `#387, #389` `pilot` only | Browser QA for 360 profiles, new Student Editor (`#387`), Family linking (`#389`); Reports page `#216` open | 140–190h |
| **M14** | Module Feature Flags, School Governance & Auth Hardening | 6 | `#221, #269, #270, #353, #354, #373` | **Stage 5** | All 6 in `master` (`#373` via `#379`) | Build isolated Platform QA fixture; independent security review of role delegation & retired credentials | 100–140h |
| **M15** | Staff Permissions Redesign & Multi-Branch Scoping | 5 | `#329, #334, #342, #345, #349` | **Stage 5** | All 5 in `master`, `pilot`, `preview` | Close open Issue `#168` (multi-school/branch browser QA) across newly branch-scoped routes | 110–150h |
| **M16** | Forest & Cream `apps/www` Rebuild & Invoice Handoff | 6 | `#208, #226, #230, #232, #234, #241` | **Stage 6** *(master `#241`)* | Live `master` candidate (preserved across merges) | Add smoke tests (currently 0 test files); reconcile marketing pricing tiers with F7 per-student pricing | 120–165h |
| **M17** | Tenant Favicons & Printable Billing Document Refresh | 2 | `#215, #365` | **Stage 5** | `#215` in `master`; `#365` `pilot` only | Cross-browser A4 print/PDF pagination check in light & dark mode; migrate 6 report-card print views | 50–70h |
| **M18** | Convex Query/Payload Performance Slimming & Shell Cache | 3 | `#323, #326, #384` | **Stage 5** | `#323, #326` in `master`; `#384` `pilot` only | Load test on 1,500+ student multi-branch tenant; verify warm-cache invalidation on rapid branch switch | 65–90h |
| **M19** | QA Evidence Harness, Click-Ripple GIFs & Test Pruning | 10 | `#196, #210, #213, #219, #258, #283, #284, #285, #324, #385` | **Stage 6** | 9 in `master`; `#385` `pilot` only | Extend `verify-melo` runner to cover `apps/platform` and `apps/apply` (currently Admin/Teacher/Portal only) | 90–125h |
| **M20** | On-Demand Vercel Deploy Pipeline, Build Fixes & V1 Recon | 11 | `#200, #307, #308, #309, #310, #318, #319, #320, #321, #356, #359` | **Stage 7** | Active across all 4 release branches | Enforce Kilo review completion check before merge; automate Convex index unstaging verification | 75–105h |
| **M21** | Release Promotion & Branch Sync Train (`preview`/`pilot`/`master`) | 31 | `#237, #250, #252, #253, #297, #298, #304–#306, #315–#317, #331–#332, #338–#339, #343, #348, #357–#358, #360–#361, #366, #368, #377–#379, #381–#382, #390–#391` | **Stage 8 (Ops)** | 7 `master`, 14 `pilot`, 10 `preview` syncs | Promote remaining 18 V2 commits to `master` after Pilot walkthrough & unstaging 9 Convex indexes | 60–90h |
| **TOTAL** | **All 21 V2 Modules** | **167** | **167 / 167 unique V2 PRs** | **0 Prod Proven** | **18 commits ahead of `master`** | **~883 conventional hrs (~120 AI-assisted hrs) remaining** | **2,545–3,470h** |

*Cross-reference note: 4 multi-domain PRs (`#203`, `#204`, `#227`, `#264`) are counted strictly once above while their shared backend/UI contracts serve M08–M11.*


*WBS Reconciliation Bridge: The 21-module range above (**2,545–3,470h**, midpoint **3,007.5h**) reflects end-to-end engineering + design + QA effort per module including partial hardening. Report 09 decomposes the exact same scope across 17 functional disciplines into **2,460.0h** Achieved V2 verification level (before John PO offset) plus **883.3h** remaining production hardening (**3,343.3h** full production-ready total).*
