# V2 timetable, maintenance and payroll backend

These APIs cover dated class schedules, teacher absence and cover, maintenance history, and payroll obligations. The Admin timetable uses the scheduling APIs below. None of these workflows sends messages, grants teaching permissions, or moves money.

## Frontend handoff

| Workflow | Convex module | Access and behavior |
| --- | --- | --- |
| Timetable | `classTimetable` | `academic.timetables.manage` in a managed membership. `listDaySlots` returns one school-local date at a time, with `needsCover`. Slot times are minutes after midnight. Use `previewSaveSlot` then `saveSlot`. New slots use version `0`; updates and cancellations use the row's version. Slots are dated, not recurring. Keep using `academic.events` for the school events calendar. |
| Absence and cover | `classTimetable` | Use `listDayAbsences`, `previewSetTeacherAbsence` / `setTeacherAbsence`, and `previewAssignCover` / `assignCover`. Previews identify the affected or conflicting slot IDs. Pass `coverTeacherId: null` to remove cover. Clear existing cover before withdrawing an absence or changing the covered slot. Cover does not change gradebook permissions. |
| Maintenance | `maintenance` | `ops.maintenance.manage`; the inventory grant alone does not include it. Use `listVendors`, `listVendorWorkOrders`, and `listWorkOrderHistory`. Save or archive through `previewSaveVendor` / `saveVendor`, open through `previewOpenWorkOrder` / `openWorkOrder`, and close or reopen through `previewChangeWorkOrderStatus` / `changeWorkOrderStatus`. An archived vendor keeps its orders but cannot take new ones. |
| Payroll | `payroll` | `finance.payroll.manage` submits or withdraws an obligation. A different person with `finance.payroll.approve` approves or rejects it. Only approvers can reverse a booked obligation. Each write has a matching `preview*` query. `listObligations` is paginated by month and restricted to payroll staff. Use **Approved and booked**, not **Paid**. |

Every write takes an `idempotencyKey`. Keep the same key when retrying the same request after a connection loss. If a reviewed record changed, refresh the preview and ask for confirmation again. Do not retry a different request with the old key. No preview writes data.

Payroll records whole kobo for a period within one month. A submitter selects a staff record and enters the amount; Melo does not calculate salary or deductions. For teachers, the preview and submitted record include the days marked absent at submission. An empty list means no recorded absence, not verified attendance. The existing model has no bus-driver attendance feed. A driver must have a school staff record.

## Admin timetable and manual cover

The approved [Timetable & Cover design](https://doop.design/c/yDCUiwC-AF?page=e658_5Gbq-) lives under Academics at `/academic/timetable`. Week, Day and By teacher show dated lessons in the school’s timezone. On phones the week becomes a day picker and agenda. The calendar links to `/academic/timetable/cover` for a selected school date and can open directly to one lesson’s cover review. Back to timetable restores the date, view, class and teacher filters.

Both routes and all timetable reads and writes require an active, permission-managed school membership with `academic.timetables.manage` and the school’s Timetable, Cover and Maintenance module enabled. Option queries return only the school timezone and display IDs and labels. They use the class’s existing subject offerings and the same active-teacher eligibility check as the writer. Existing lesson and absence rows include the labels for their references. Options report when their read limit is reached. Week makes up to seven bounded day reads and refers the scheduler to Day view for more lessons rather than showing partial counts as complete.

Schedulers can add, edit and cancel one dated lesson, record or withdraw one full-day teacher absence, and assign or remove cover for one lesson. The client previews each change, rechecks before confirming, and reuses the request key if the same save needs a retry. The server still checks authorization, current versions and conflicts in the write transaction. Changing a covered lesson or withdrawing an absence with cover requires removing cover first. This UI does not change `classTimetableSlots`, `teacherAbsenceDays`, or the existing mutation contracts. It does not generate recurring schedules, assign cover automatically, record staff arrivals, or change results permissions.

## Data flow and schema

- `schema/v2MondayOps.ts` adds school-scoped timetable slots, teacher absence days, maintenance vendors, work orders, and append-only work-order history. Creating cover checks the current absence, teacher membership and schedule inside the same transaction. The slot version prevents overwriting intervening changes.
- `schema/v2Payroll.ts` adds school-scoped `payrollObligations`. A submission fixes the payee, period, amount and optional teacher absence snapshot. A separate reviewer commits the decision and staff OpEx entry in one transaction. Reversals append a negative expense, leaving the original entry and review intact. Withdrawn or rejected obligations never post an expense.
- `operatingExpenseEntries.source` is optional for existing records. Individual payroll entries and payroll-inclusive totals require a payroll grant in addition to the applicable OpEx or finance-report grant. The summary returns `includesPayroll: false` when payroll is excluded. Label those figures accordingly, including cost per student. Payroll corrections cannot go through the ordinary OpEx void mutation. OpEx entries and general audit summaries omit the payee and private payroll reason.
- Each successful write records the request and a safe `auditEvents` entry in the same transaction. Replays recheck current authorization and do not write again. The new tables are registered for tenant purge and demo reset. No existing records need a backfill for these APIs.

## Still open

- Safeguarding reports need the counsel-approved access, escalation and retention process in [D01](D01_ComplianceControlDossier.md). Do not repurpose work orders or general audit text to store incident notes.
- Bank disbursement, external payroll integrations and statutory calculations are not included. Live disbursement remains gated by legal and compliance review.
- The [Agent Control Class Cover pilot](V2AgentClassCover.md) uses these preview and version checks. It is off by default and covers a single proposal at a time, not general MCP access.
