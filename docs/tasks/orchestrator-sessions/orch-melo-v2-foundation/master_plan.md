# Takomi Orchestration Master Plan — Melo Schools V2 (`orch-melo-v2-foundation`)

**Session ID:** `orch-melo-v2-foundation`
**Integration Branch:** `v2` (baseline tag: `v2-foundation-v0`, branched from `origin/master` `6a0cc734`)
**Owner:** John (CEO / Technical Direction) & Sharon (COO / Task Coordination)
**Blueprint:** [`docs/v2/README.md`](../../../v2/README.md)

---

## Skills Registry (Bundled Permanently in `.agents/skills/`)

| Skill | Path | When Used |
| --- | --- | --- |
| `melo-v2-guard` | `.agents/skills/melo-v2-guard/SKILL.md` | **Mandatory** pre-PR & PR compliance audit across every V2 slice |
| `delivery-loops` | `.agents/skills/delivery-loops/SKILL.md` | `sol-loop`, `council`, `full-stop`, `full-send` PR delivery |
| `unslop-gpt-ui` | `.agents/skills/unslop-gpt-ui/SKILL.md` | UI copy hygiene on every user-facing page |
| `frontend-ui` | `.agents/skills/frontend-ui/SKILL.md` | High-craft UI/UX design & implementation |
| `convex` | `.agents/skills/convex/SKILL.md` | Convex schema, queries, mutations, actions, tests |
| `engineering-principles` | `.agents/skills/engineering-principles/SKILL.md` | Clean module boundaries, state, and diffs |
| `code-review` | `.agents/skills/code-review/SKILL.md` | Pre-merge standards & spec review |
| `grill-me` | `.agents/skills/grill-me/SKILL.md` | Stress-testing sub-feature requirements before building |
| `sync-docs` | `.agents/skills/sync-docs/SKILL.md` | Keeping `docs/features/` & `docs/v2/` synchronized |
| `takomi` | `.agents/skills/takomi/SKILL.md` | Adding/claiming/expanding orchestration task slices |
| `verify-melo` | `.agents/skills/verify-melo/SKILL.md` | Real browser QA verification & review evidence |

---

## Dependency DAG

```text
00_v2_foundation_setup (DONE)
   ├──► 01_www_forest_cream_rebuild        (Phase 1 — Parallel)
   ├──► 02_route_registry_and_admin_shell  (Phase 1 — Parallel)
   └──► 03_immutable_ledger_collections    (Phase 1 — Parallel, integrates into 02 shell)
          │
          ├──► 04_gate_attendance_isolation       (Phase 2 — depends on 02 RBAC + 03 clearance)
          └──► 05_admissions_capacity_and_opex    (Phase 2 — depends on 02 shell + 03 finance)
                 │
                 └──► 06_phase3_ops_payroll_agent_control (Phase 3 — builds on 01–05 seams)
```

---

## Task Table & Progress Checklist

| # | Slice | Phase | Suggested Owners | Status | Folder |
| --- | --- | --- | --- | --- | --- |
| `00` | V2 Foundation, Council, Docs, Skills & `@school/ui` Scaffold | Foundation | John + Council | Done | `completed/00_v2_foundation_setup.task.md` |
| `01` | `apps/www` Forest & Cream Rebuild + Favicon Hardening | Phase 1 | Monjola, Johanan, Justina | Pending | `pending/01_www_forest_cream_rebuild.task.md` |
| `02` | Unified Route Registry, Admin Shell & Global Search / 360° Profiles (`#153`, `#163`) | Phase 1 | Johanan, Michael, Justina, Ifechukwude | Pending | `pending/02_route_registry_and_admin_shell.task.md` |
| `03` | Immutable Financial Ledger & Collections Boss View | Phase 1 | Ifechukwude, Justina, John | Pending | `pending/03_immutable_ledger_and_collections_boss_view.task.md` |
| `04` | Gate Attendance (`/gate`) RBAC Isolation, Break-Glass Reveal & Offline Lease | Phase 2 | Ifechukwude, Justina | Pending | `pending/04_gate_attendance_and_ops_isolation.task.md` |
| `05` | Admissions Seat Capacity / Waitlists + Monthly OpEx & Inventory (`/ops`) | Phase 2 | Justina, Ifechukwude, Johanan | Pending | `pending/05_admissions_capacity_and_opex_inventory.task.md` |
| `06` | Monday Morning Ops Pack, Payroll Ledger & Agent Control MCP (`#151`) | Phase 3 | John, Ifechukwude, Justina | Pending | `pending/06_phase3_ops_payroll_and_agent_control.task.md` |

### Backend handoff

- `02a`, `03a`, `02c-be`, `04a` and `05a` are on `origin/v2` through PRs `#183`, `#186`, `#202`, `#201` and `#203`. The remaining work in those slices is tracked separately from the merged backend.
- `06a` timetable, absence, cover and maintenance, plus `06b` payroll obligations, are implemented locally on `feat/v2-ops-payroll-and-agent-mcp`. See the [backend task and handoff](in-progress/06a_monday_ops_and_payroll_backend.task.md). `06c` has a local [Class Cover HTTP pilot](../../../features/V2AgentClassCover.md), disabled by default. Safeguarding, the approval UI, broader MCP access and live payouts are still open.
- Keep the current Admin and Collections worktree separate. The `02c` [bulk certification backend for #163](../../../features/BulkReportCardCertification.md) adds class readiness and submission APIs without touching Admin. The confirmation screen and 360° views are separate UI work.
- `03c` follows the `03b` review; `getCollectionsPage` already pages invoice contributions, but the client must merge all pages by class and student before presenting a whole-term result. Do not treat the first page as a whole-term total.

## How Teammates & Agents Expand This Session
1. Move a task file from `pending/` to `in-progress/` on your `feat/v2-<slice>` branch when claiming it.
2. Break large slices into sub-tasks (`02a_...task.md`, `02b_...task.md`) whenever two developers want to parallelize cleanly.
3. Move completed task files to `completed/` in the PR that satisfies their Acceptance Criteria, and update this `master_plan.md`.
