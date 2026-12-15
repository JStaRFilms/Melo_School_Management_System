# Admin subject assignments, student editor and family

## What staff can do

- **Subject assignments** (`/academic/students`): choose a class and session, assign subjects in the table or phone picker, and select a student’s name to open the [student drawer](./AdminRecordProfiles.md#profiles) on Overview. Enrollment staff can open the dedicated editor from Overview. Select the name in the drawer to open the full student profile. There is no admission form or profile editor in the assignments view.
- **Student directory and editor** (`/academic/students/edit`): search the enrollment directory by name or admission number and filter by enrollment status. Open Identity & photo, Placement, Parents & contacts, or Enrollment history. Start an admission explicitly from the directory. Student onboarding and the existing transfer, corrections, and import workflows remain separate.
- **Family** (`/admin/records/family?studentId=…`): open the household linked to an authorized student, select a guardian, and see linked students. Finance viewers can see how much was applied to each student’s issued fees for a specified term and currency. This does not identify a payer.

The route links preserve the branch, class, session, related term, and selected student. Subject assignments and the editor support the selected branch. The separate Family record and legacy student routes still require the account’s default school; the editor’s Parents & contacts section remains available on the selected branch. A term never scopes subject assignments. The [approved Doop study](https://doop.design/c/yDCUiwC-AF?page=melo-students-flow-study) describes the layout; the live views use actual records.

## Data flow and permissions

The canonical Admin route registry governs access. The editor uses the existing profile, photo, enrollment, and household reads and mutations. Changing a student’s active class still requires review. Enrollment history and transitions stay separate from identity edits.

Family opens through the student, not a caller-supplied family or guardian ID. The route confirms the anchor student in the selected school via `getStudentProfile`, then loads the household via `getFamilyRecordProfile`, which requires `enrollment.intakes.manage`, enforces the school boundary, and includes non-archived linked students regardless of enrollment status (active, suspended, graduated, withdrawn). Guardian selection is limited to the returned links. Finance data is requested only when the viewer has `finance.reports.view` and the Billing/Collections workspace section (`/billing/collections`) is enabled; it reads bounded per-student term totals via `getFamilyTermAppliedFees` scoped to school, household, session, term, and currency (excluding draft and cancelled invoices and avoiding school-wide payment scans). An unavailable read or no issued invoices is not reported as zero.

No schema, mutation, or deployment is required. [#287](https://github.com/JStaRFilms/Melo_School_Management_System/issues/287) tracks what is not wired, including sending a reviewed email to one selected guardian.

## Browser acceptance

On isolated synthetic QA, open Subject assignments from People and from a class. Select a student, make a permitted subject change, and reload to confirm it. Open the student editor, use directory search, and confirm the same branch/class/session/term and selected student on return. Check identity, current placement and separate enrollment history. Open Family, switch guardians, and check that the return link reopens Parents & contacts. With Finance access, verify applied amounts, zero and no-issued-fees states for the chosen term. Without it, verify no fee section; a user without enrollment access must not open the family directly. Repeat the profile and subject selection on a phone. Do not send email or exercise payment paths.
