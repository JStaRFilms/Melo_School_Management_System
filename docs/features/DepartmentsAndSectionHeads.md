# Departments and section heads

Backend for [#282](https://github.com/JStaRFilms/Melo_School_Management_System/issues/282). A Head of Department can see score-entry and lesson-plan progress for assigned subjects. A Section Head can certify or release reports for assigned classes, depending on the section's settings. Neither assignment adds a branch-wide capability. The Admin UI is separate and needs design approval.

## Configure a department or class section

Use `api.functions.academic.academicLeadership`. Send an explicit `schoolId` on every call. `listDepartments` and `listClassSections` accept Convex pagination options, and list archived records only when `archived: true`.

| Change | Preview query | Mutation |
| --- | --- | --- |
| Create or edit a department | `previewSaveDepartment` | `saveDepartment` |
| Create or edit a class section | `previewSaveClassSection` | `saveClassSection` |
| Archive a department | `previewArchiveDepartment` | `archiveDepartment` |
| Archive a class section | `previewArchiveClassSection` | `archiveClassSection` |

A save takes a name and a full replacement `membershipIds` list. Departments also take `subjectIds` and an optional `code`. Class sections take `classIds`, `canCertifyReports`, and an optional `canPublishReports` that defaults to `false` on each save. Omit `scopeId` to create one, or pass it to edit or restore an archived scope. Restoring requires explicitly setting the staff assignments again. Archiving removes every assignment immediately. Classes can belong to overlapping sections; access applies if any assigned active section authorizes the operation.

Department management requires `academic.subjects.manage`. Section management requires `academic.classes.manage`. Turning on or retaining either report authority flag in a save also requires branch-wide `academic.report_cards.publish_final`, so a classes-only manager cannot grant it to themselves. These endpoints require a canonical membership with managed permissions or canonical proprietor authority. Platform admins and unmanaged legacy admin roles cannot configure scopes. Assignees must be active staff in the school, and Section Heads must have managed permissions. Each scope supports up to 32 subjects or classes and 12 staff members. Each member can hold up to 24 active assignments of each type per school.

Previews return the proposed change, current revision and assignments, and a `reviewedKey`. Pass the same arguments plus that key and an `idempotencyKey` to the mutation. If the record changed, review it again. The mutation checks permissions and referenced records in the write transaction. Within the school, replaying the same request as the same member returns the original scope ID without another write or audit event. A key used for a different request is rejected. To reverse a setup change, preview and save the prior settings or archive the scope; posted reports are not modified by that change.

## Head of Department read access

`getMyLeadershipScopes({ schoolId })` lists the signed-in staff member's assigned departments and class sections. `getDepartmentProgressOverview({ schoolId, departmentId, sessionId, termId, subjectId?, classId?, paginationOpts? })` requires an active assignment to that department. It rejects a subject outside the department, a class that does not offer a department subject, and any school or period mismatch. It does not grant access to the branch-wide score-entry query.

- `scoreEntry` uses the existing score-entry rules for the period's roster, subject selections and recorded scores. The response includes counts and status per class and subject, not individual scores. A request can review up to six offerings at a time. If the department overview reaches that limit, select one subject and use `paginationOpts` with `scoreEntry.nextCursor`, or narrow to a class. A `limit_reached` response is not a completion result.
- `lessonPlans` counts review states for lesson-plan artifacts linked to a topic in the selected term. It returns no plan text or student information. Plans are stored by subject and level, not by class; a class filter narrows the counts to that class's level. Unlinked plans are not counted. If the subject or level has more than 32 candidate artifacts, the response reports `limit_reached` instead of an incomplete count.

## Section Head report access

Pass `schoolId` and `classId` explicitly. The report functions check the live membership and section at each call, including retries. The normal branch-wide capability checks still apply to anyone acting outside a section grant. An explicit restriction on report publication blocks scoped certification and release; an explicit restriction on preview blocks scoped preview. Removing the assignment, archiving the section or disabling a flag stops future operations. It does not retract reports already visible to families.

| Section flag | Existing endpoints that accept the scoped grant |
| --- | --- |
| `canCertifyReports` | `reportCards.getStudentReportCard`, `reportCards.certifyStudentReportCard`, `bulkReportCertification.previewClassCertification`, `bulkReportCertification.certifyClassReports` |
| `canPublishReports` | `resultPartialRelease.previewPartialClassRelease`, `resultPartialRelease.publishReadyClassReports`, `resultPublication.getClassReadiness`, `resultPublication.releaseClassResults` |

Full-term and midterm CA reports use the same authorization checks. Certification does not publish. Readiness, enrollment, score validation, pause controls, confirmation and review keys still apply. Bulk certification and publication waves keep their existing `idempotencyKey` contracts; single certification and immediate full-class release reuse the existing issued report or active reviewed release on retry. Scoped full-class release is immediate and does not send parent emails. Scheduling, exclusions, revocation, recertification and report comment editing retain their existing permissions. Department nudges, timetable/cover oversight, and section-specific report titles or signatures are outside this backend slice.

## Data, audit and cleanup

`schema/v2AcademicLeadership.ts` adds four tables without modifying any existing table or report snapshot:

- `academicDepartments` and `classSections` hold the configuration and its revision. They are indexed by school and archive status.
- `academicLeadershipAssignments` links `branchMemberships` to a department or class section. Both membership-to-scope and scope-to-members queries use bounded indexes. Department lookup for a specific HOD and department is an exact index lookup.
- `academicLeadershipRequests` stores school-scoped request receipts, keyed by idempotency key and bound to the acting membership and reviewed change.

All four tables are included in schema coverage, tenant purge and demo reset. Group and platform identities do not gain tenant authority through these tables. Management writes log the acting membership and target. Scoped certification and release log the acting membership and section ID alongside the existing report or release audit event. Existing snapshots and family visibility rules are unchanged.
