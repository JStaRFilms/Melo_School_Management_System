# 06a and 06b: Timetable, maintenance and payroll backend

## Objective and scope

Add the Phase 3 backend for dated lesson slots, teacher absence and class cover, vendor work order history, and reviewed payroll obligations. Keep existing school calendars, teacher permissions and payment providers unchanged. No Admin pages or live disbursement work in this branch.

## Completion criteria

- [x] School-scoped queries and writes check managed membership and the exact operation capability.
- [x] Dry runs show affected slots or conflicting records. Writes use versions and idempotency keys, with auditable cancellation or correction.
- [x] Payroll requires a separate approver and posts to staff OpEx in the same transaction. Reversal appends an offsetting expense. Neither action pays a worker.
- [x] Focused Convex integration tests cover invalid scope, stale edits, schedule conflicts, replay, and payroll reconciliation. Schema coverage includes tenant purge and demo reset.
- [ ] Review and merge the backend branch. No app, deployment or provider has been updated.

## Deliverables

- `packages/convex/functions/classTimetable.ts`, `maintenance.ts`, and `payroll.ts`
- `packages/convex/schema/v2MondayOps.ts` and `v2Payroll.ts`
- [Frontend handoff and rollout boundaries](../../../../features/V2MondayOpsAndPayroll.md)

## Remaining Phase 3 work

- **Safeguarding:** Confirm who can report, see and escalate cases, and how the school handles retention and deletion. [D01](../../../../features/D01_ComplianceControlDossier.md) calls for counsel approval. No case storage or audit exposure was added here.
- **Agent Control (#151):** Decide the first external operation and credential lifecycle before exposing the API. Start with one school and an allowlisted preview/request flow. A human with current domain permission approves exact versioned arguments; the agent token cannot approve or directly execute. Audit and recheck revocation server-side. Do not expose payroll, safeguarding or break-glass data to the first integration.
- **Live payroll payouts:** Olamide's compliance review remains a prerequisite. Payouts have no adapter on this branch.
