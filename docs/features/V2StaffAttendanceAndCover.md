# V2 staff arrivals, teacher absences and suggested cover

A school can record staff clock-ins, mark teacher absences by date or time, and review cover before assigning it. These APIs require the `mondayOps` school feature. They do not change payroll, gradebook access, or the existing manual timetable APIs.

## Admin workflow

Academics → Timetable & Cover keeps the dated timetable and manual Cover desk. Staff Arrivals shows a selected school date and supports self clock-in and clock-out for the current school day. Staff need timetable access and `staff.list.view` or `staff.profiles.edit` to open the roster. Updating rules or correcting attendance requires `staff.profiles.edit`.

The Cover desk previews a date range or a repeated partial-day absence before saving. Suggested cover checks the loaded, unassigned lessons and keeps existing assignments. Staff review the recommendations before assigning them; manual assignment and removal remain available.

Weekly Template reads the active class offerings and eligible teachers using `weeklyTimetable.getClassSetup`. Staff preview and save a recurring template separately from adding dated lessons. When adding dated lessons, the server supplies a preview token. Staff choose new lessons without clashes; the server rejects an outdated preview, and existing dated lessons are not overwritten. The UI uses the existing `weeklyTimetablePatterns`, `weeklyTimetableOccurrences` and `weeklyTimetableRuns` tables. This work adds no tables or schema fields.

## Frontend API contract

| Workflow | API under `api.functions` | Use |
| --- | --- | --- |
| Arrival rules | `staffAttendance.getStaffArrivalRules` / `updateStaffArrivalRules` | Read with `staff.list.view` or `staff.profiles.edit`. Edit with `staff.profiles.edit`; send `expectedVersion` (`0` for defaults). Rules use school-local minutes after midnight. The default is 08:00 with no grace period. The optional cutoff is for missing-clock-in follow-up; it never marks a staff member absent. |
| Clock in or out | `staffAttendance.recordStaffClockIn` / `recordStaffClockOut` | Self-service for active staff with a linked school membership. Send `schoolId` and a request key; the server supplies the time, school-local day and staff identity. Clock-out requires an open clock-in on that school day. |
| Arrivals roster | `staffAttendance.listStaffDailyArrivals` | Requires `staff.list.view` or `staff.profiles.edit`. Send `day` (`YYYY-MM-DD`), optional name search and status filter, and `paginationOpts` (up to 50). Counts apply to the name search before the status filter. Use the returned `continueCursor` as-is; restart when the date or filters change. If `counts.limitReached` is true, the roster totals are incomplete. Only `staff.profiles.edit` can see reasons and notes. |
| Attendance correction | `staffAttendance.annotateStaffAttendanceDay` | Requires `staff.profiles.edit`. Send staff ID, day, reason, status (`present`, `late`, `absent`), and the displayed `expectedVersion` (`0` for no stored record). It keeps recorded clock times. A later clock event does not replace the override. |
| Teacher absence | `teacherAbsences.previewTeacherAbsenceRange` / `recordTeacherAbsenceRange` | Requires `academic.timetables.manage`. Enter up to 31 inclusive dates with a structured reason and optional note. Supply both minutes to repeat a partial-day window across the range, or omit both for full days. The preview shows existing availability, impacted lessons, already-covered and newly-uncovered lessons, and cover conflicts. Only staff with `staff.profiles.edit` can read recorded reasons and notes in this preview. The manual timetable reads never return them. Use `withdraw: true` and omit the time window to review and withdraw a range. Resolve listed conflicts before saving. |
| Suggested cover | `coverSuggestions.previewAutoCoverSuggestions` / `applyAutoCoverSuggestions` | Requires `academic.timetables.manage`. Preview a school day or select up to 100 slot IDs. Show suggestions, slots without suggestions, and preserved assignments. `limitReached` means the scan or ranking was incomplete; do not imply that every slot was checked. On explicit confirmation, submit `approved: true` and only the selected `{ slotId, coverTeacherId, expectedVersion }` entries. Refresh the preview if the timetable changes. Remove an approved pick through the existing `classTimetable.assignCover` with `coverTeacherId: null`. |

Every write takes `idempotencyKey`. Reuse it only to retry the same request. The server rechecks permissions on replay. A rejected batch makes no changes. `no_clock_in` means there is no clock-in or confirmed status; never show it as `absent`.

## Data flow and schema

- `staffArrivalRules` holds one versioned rule per school. `staffAttendanceDaily` stores one row per staff user and school-local day when there is a clock event, full-day absence, or override. Missing roster rows are projected as `no_clock_in`; no background job creates absence records.
- `teacherAbsenceDays` keeps its existing school/day/teacher key and adds optional reason and minute fields. A full-day save updates the attendance row in the same transaction without clearing clock times or replacing an existing staff correction. Partial-day edits and withdrawals clear only the status derived from an earlier full-day absence. A staff correction does not withdraw a scheduled teacher absence.
- Cover uses overlapping half-open time ranges. It checks active, same-school canonical teacher memberships, current lessons and cover assignments, and confirmed absence. It prefers subject history, then lighter daily load. Picks earlier in the batch count toward load and block overlapping picks. The confirmation mutation checks availability and slot versions again, then applies the batch and writes its audit events in the same transaction.
- Attendance records, rules, and request receipts are school-owned. They are in the schema coverage and tenant cleanup lists. Audit summaries do not copy private notes.
- The existing manual timetable APIs and payroll snapshot still read the legacy `absent` flag as a day-level signal. A manual absence change clears the earlier time window and reason. Use the new previews for exact partial-day behavior. No payroll deductions or period calculations use staff clock times.
