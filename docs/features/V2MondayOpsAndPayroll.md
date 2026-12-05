# V2 timetable, maintenance and payroll backend

These APIs cover dated class schedules, teacher absence and cover, maintenance history, and payroll obligations. They do not add Admin pages, send messages, grant teaching permissions, or send money.

## Frontend handoff

| Workflow | Convex module | Access and behavior |
| --- | --- | --- |
| Timetable | `classTimetable` | `academic.timetables.manage` in a managed membership. `listDaySlots` returns one school-local date at a time, with `needsCover`. Slot times are minutes after midnight. Use `previewSaveSlot` then `saveSlot`. New slots use version `0`; updates and cancellations use the row's version. Slots are dated, not recurring. Keep using `academic.events` for the school events calendar. |
| Absence and cover | `classTimetable` | Use `listDayAbsences`, `previewSetTeacherAbsence` / `setTeacherAbsence`, and `previewAssignCover` / `assignCover`. Previews identify the affected or conflicting slot IDs. Pass `coverTeacherId: null` to remove cover. Clear existing cover before withdrawing an absence or changing the covered slot. Cover does not change gradebook permissions. |
| Maintenance | `maintenance` | `ops.maintenance.manage`; the inventory grant alone does not include it. Use `listVendors`, `listVendorWorkOrders`, and `listWorkOrderHistory`. Save or archive through `previewSaveVendor` / `saveVendor`, open through `previewOpenWorkOrder` / `openWorkOrder`, and close or reopen through `previewChangeWorkOrderStatus` / `changeWorkOrderStatus`. An archived vendor keeps its orders but cannot take new ones. |
| Payroll | `payroll` | `finance.payroll.manage` submits or withdraws an obligation. A different person with `finance.payroll.approve` approves or rejects it. Only approvers can reverse a booked obligation. Each write has a matching `preview*` query. `listObligations` is paginated by month and restricted to payroll staff. Use **Approved and booked**, not **Paid**. |

Every write takes an `idempotencyKey`. Keep the same key when retrying the same request after a connection loss. If a reviewed record changed, refresh the preview and ask for confirmation again. Do not retry a different request with the old key. No preview writes data.

Payroll records whole kobo for a period within one month. A submitter selects a staff record and enters the amount; Melo does not calculate salary or deductions. For teachers, the preview and submitted record include the days marked absent at submission. An empty list means no recorded absence, not verified attendance. The existing model has no bus-driver attendance feed. A driver must have a school staff record.

## Data flow and schema

- `schema/v2MondayOps.ts` adds school-scoped timetable slots, teacher absence days, maintenance vendors, work orders, and append-only work-order history. Creating cover checks the current absence, teacher membership and schedule inside the same transaction. The slot version prevents overwriting intervening changes.
- `schema/v2Payroll.ts` adds school-scoped `payrollObligations`. A submission fixes the payee, period, amount and optional teacher absence snapshot. A separate reviewer commits the decision and staff OpEx entry in one transaction. Reversals append a negative expense, leaving the original entry and review intact. Withdrawn or rejected obligations never post an expense.
- `operatingExpenseEntries.source` is optional for existing records. Individual payroll entries and payroll-inclusive totals require a payroll grant in addition to the applicable OpEx or finance-report grant. The summary returns `includesPayroll: false` when payroll is excluded. Label those figures accordingly, including cost per student. Payroll corrections cannot go through the ordinary OpEx void mutation. OpEx entries and general audit summaries omit the payee and private payroll reason.
- Each successful write records the request and a safe `auditEvents` entry in the same transaction. Replays recheck current authorization and do not write again. The new tables are registered for tenant purge and demo reset. No existing records need a backfill for these APIs.

## Still open

- Safeguarding reports need the counsel-approved access, escalation and retention process in [D01](D01_ComplianceControlDossier.md). Do not repurpose work orders or general audit text to store incident notes.
- Bank disbursement, external payroll integrations and statutory calculations are not included. Live disbursement remains gated by legal and compliance review.
- The [Agent Control Class Cover pilot](V2AgentClassCover.md) uses these preview and version checks. It is off by default and covers a single proposal at a time, not general MCP access.
