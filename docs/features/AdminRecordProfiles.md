# Admin record search and profiles

Use **Search** in the Admin header to find a permitted page, student, staff member or class. Press Ctrl/⌘ K or `/` to open it from the keyboard. `/` does not interrupt typing in a field. Page matches come from the Admin route registry. Record matches come from the signed-in school and respect the directory permissions checked by Convex.

## Profiles

The [First Bell profile board](https://doop.design/c/yDCUiwC-AF?page=qpPrqsGuVd) is the design reference. Student and Class profiles keep their selected class, session and term in the link when you change sections. A graded report also links to the learner’s Student profile. **Back to report** returns to the same learner and period.

- **Student:** Read enrollment details where permitted. Fees shows issued-invoice totals for the selected class and term. Results opens the report card for that learner and period. Attendance shows recorded report-card fields, not Gate logs.
- **Class:** Fees shows class totals, Results opens the class report roster, and Roster lists students in that session. Attendance shows configured school days, not a headcount or a class-wide attendance rate.
- **Staff:** Read the staff member’s title and work email. This does not open payroll, compensation or account settings.

Sections without the required capability are omitted. Direct links do not grant access. Student and Class profiles use the default-school context of their existing workspaces. Staff profiles also support the selected branch when the viewer has explicit membership and directory access.

## Data flow

`AdminWorkspaceFrame` queries `searchAdminRecords` only when Search is open and the input has at least two characters. Search routes through the shared registry. Profile tabs use existing enrollment, academic and Collections reads and do not write school data. `getAdminStaffRecord` checks directory access and resolves one active, same-school legacy user or canonical membership. There is no new table, index or backfill.

## Browser acceptance

On isolated Demo Academy, check Search on desktop with `/` and on phone with the button. Open a learner, switch sections, open the report and return to it from the profile. Open a class, switch from Roster to Results, and check that all three period identifiers survive. Open a staff match with directory access. With a restricted account, check Search still finds permitted pages and that a guessed profile URL does not reveal the record. For bulk certification, open a graded class in the active period, check the page-level eligibility and blocker labels, review a selection, and cancel without saving. The server commit, replay and changed-report outcomes also have local integration coverage. Do not certify any report from the baseline cohort during screenshot capture.
