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

## Weekly timetable handoff

- `weeklyTimetable.getClassSetup` returns the class pattern and existing subject offerings with eligible teachers. Options come from the subject offering, subject assignments and the active session's form teacher, with the recorded class form teacher as a fallback. A timetable allocation does not grant teaching or grading rights. No pattern means manual scheduling. A saved pattern never adds dated lessons on its own.
- Call `previewSavePattern` / `savePattern` with the whole class pattern. Use version `0` for a new pattern. Each allocation has a target in whole weekly minutes, an optional assigned teacher and explicit lesson times. `weekday` runs from `0` for Sunday to `6` for Saturday. Unassigned subjects can have targets, but they cannot have placed lessons. The preview returns placed and unfilled minutes for each target. The class pattern supports up to 60 offerings and 48 placed lessons.
- Call `previewGenerateLessons` for an inclusive date range of up to 31 school days. A row is selectable only when `previousSlotId` is null and `conflicts` is empty. Conflict rows identify the dated lesson, its version, and whether the class, teacher or both are busy. A teacher busy covering another lesson is also a conflict. The API does not move lessons, pick cover, or infer holidays. Review the dates before choosing rows.
- Send the same class, dates and pattern version to `generateLessons` with the preview's `reviewToken`, chosen `selectedKeys`, and `confirmed: true`. A new conflict or changed preview stops the entire request. The mutation returns a run ID and the new dated slot IDs. Existing manual lessons and cover stay untouched. To undo a generated lesson, use the normal dated cancellation flow and remove cover first if assigned. Moving or cancelling a generated slot does not let a later run regenerate its original class, date and start time. Use the manual flow if staff choose to reinstate it.

## Recurring payroll handoff

- Use `recurringPayrollSetup` to list pay groups, save a schedule, pause it and manage the pay history for each worker. Reads require a payroll manage or approve grant. Writes require `finance.payroll.manage`. Use the matching preview before each write. Monthly periods start on the first day of a calendar month. For `every_28_days`, subsequent periods start at 28-day intervals from the group's anchor day. Dates are inclusive. Pausing stops new draft creation, not reads or changes to pay history. A schedule never queues a job.
- A pay record holds an agreed amount in whole kobo for one period of that group's cadence. Use payee version `0` for the first record, then the current payee version. Each new amount or end date must be later than the last effective date. An end date stops the rate on that day. Ending or adding a rate leaves earlier records and saved drafts intact.
- In `recurringPayrollDrafts.previewCreateDraft`, pass the group version, period start and 1 to 100 selected group payee IDs. Staff with no active rate in the selected period appear in `excludedPayeeIds`. For a rate starting, changing or ending during the period, a known partial service period, or a staff record that needs review, show the returned reason and leave the amount blank. Rates effective on the first day apply at the start. Melo does not prorate. Treat missing service history as unknown, not as evidence of attendance or a known start date.
- Send the same selection and `reviewToken` to `createDraft` with `confirmed: true`. The draft freezes period dates, rate inputs, known service windows, amounts and review reasons. Use `listDrafts` / `getDraft` to reopen it. A group can have only one undiscarded draft for a period. `previewDiscardDraft` / `discardDraft` retains the old snapshot and lets staff start a new review. Pausing, discarding and rate changes never rewrite that snapshot.
- If `crossMonth` is true, the full period stays in draft and needs review. Do not silently split it or send it to the month-bound obligation API. There is no draft-to-obligation write, exception amount override, booking, approval, payout or statutory calculation in these APIs. Existing obligations keep their separate submission, review and reversal flow.

## Data flow and schema

- `schema/v2MondayOps.ts` adds school-scoped timetable slots, teacher absence days, maintenance vendors, work orders, and append-only work-order history. Creating cover checks the current absence, teacher membership and schedule inside the same transaction. The slot version prevents overwriting intervening changes.
- `schema/v2Payroll.ts` adds school-scoped `payrollObligations`. A submission fixes the payee, period, amount and optional teacher absence snapshot. A separate reviewer commits the decision and staff OpEx entry in one transaction. Reversals append a negative expense, leaving the original entry and review intact. Withdrawn or rejected obligations never post an expense.
- `operatingExpenseEntries.source` is optional for existing records. Individual payroll entries and payroll-inclusive totals require a payroll grant in addition to the applicable OpEx or finance-report grant. The summary returns `includesPayroll: false` when payroll is excluded. Label those figures accordingly, including cost per student. Payroll corrections cannot go through the ordinary OpEx void mutation. OpEx entries and general audit summaries omit the payee and private payroll reason.
- `schema/v2WeeklyTimetable.ts` stores school-owned class patterns, generation runs and occurrence receipts. Generation checks the current pattern and dated conflicts before inserting new `classTimetableSlots`, receipts and the audit in one mutation. Occurrence receipts preserve the original date and time if someone moves or cancels a dated slot.
- `schema/v2RecurringPayroll.ts` stores school-owned schedules, pay group members, append-only rate history and draft snapshots. Only the draft's discard state and version may change after saving it. The draft path reads staff service history and never writes an obligation or expense.
- Each successful write records the request and a safe `auditEvents` entry in the same transaction. Replays recheck current authorization and do not write again. The new tables are registered for tenant purge and demo reset. No existing records need a backfill for these APIs.

## Local verification

The Convex integration tests cover weekly gaps, Sunday and Saturday placement, current class and teacher conflicts including cover, stale reviews, retries and cancellation without regeneration. Payroll tests cover leap-month and cross-month dates, stale previews, rate history, exceptions, draft discard and the absence of bookings or queued jobs. This change has no browser or deployment evidence.

## Still open

- Safeguarding reports need the counsel-approved access, escalation and retention process in [D01](D01_ComplianceControlDossier.md). Do not repurpose work orders or general audit text to store incident notes.
- Bank disbursement, external payroll integrations and statutory calculations are not included. Live disbursement remains gated by legal and compliance review.
- The [Agent Control Class Cover pilot](V2AgentClassCover.md) uses these preview and version checks. It is off by default and covers a single proposal at a time, not general MCP access.
