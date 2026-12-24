# Historical report recovery

[#142](https://github.com/JStaRFilms/Melo_School_Management_System/issues/142) adds a staff-only Convex workflow for graded, full-term reports in inactive or completed periods. Staff can confirm the original grading rules and class register without reopening the period. Certification and release are separate decisions. No Admin screens change.

## Operator flow

All calls use `api.functions.academic.historicalRecovery`. Select the exact school, session, term and, where required, class and student.

1. Call `getHistoricalRecoveryDiagnostics`. It lists class and student blockers with plain-language messages, `nextStep` codes and counts by cause. Candidates come from that term's scores, imported term totals, issued full-term reports and confirmed historical enrollments, not the current class list. A student with none of those records cannot be discovered automatically. Check the original register even if every displayed candidate looks ready.
2. Use `previewHistoricalGradingPolicyRecovery`, then `recordHistoricalGradingPolicyRecovery`. Enter the original grade bands and `provenanceNote`, such as the approved grading schedule reference. The server validates that the bands cover 0 to 100. It never uses the live grading bands for a recovery report. Saving historical rules does not change the live policy or replace an earlier historical save.
3. For each student on the original register, use `previewHistoricalEnrollmentRecovery`, then `confirmHistoricalEnrollmentEvidence`. Provide the complete subject list for the original class and term, with a source reference. Scores help find candidates but do not prove enrollment or subject offerings. Students who moved, graduated, transferred out or were archived can be reviewed if their original student record still belongs to this school. An operator can add a student with no marks by confirming their enrollment explicitly. The lack of marks still blocks certification. Use `useRecordedGradeFor` only for subjects whose saved grade and remark were verified against an original record. The review shows those values, and certification will not use them if they change. Otherwise grades come from the reviewed historical bands.
4. Open `previewHistoricalCertification` for a student. Review the report and use its digest with `certifyHistoricalReport`. Pass `allowInactivePeriodRecovery: true` and a reason. The server checks subject evidence and complete scores, then writes a new immutable issued copy through the standard certification writer. An existing issued copy is never overwritten.
5. Send the exact `reviewedRoster` from the complete original register to `previewHistoricalRelease`. It must match all discovered and confirmed students, with no duplicates or unresolved candidates. The school must confirm every student's evidence and every report must be certified and still match the reviewed records. Call `releaseHistoricalClassResults` with the reviewed digest, the same roster, `allowInactivePeriodRecovery: true` and a reason. Release is immediate, class-wide and does not send emails. It uses the same publication and pinned reports as ordinary release.

Each write takes its own `idempotencyKey` and the `reviewedDigest` from the matching preview. Use a new key when submitting a changed request. The server checks current authority and recomputes the review before a first write. The same authorized request can replay without another write or audit event. A previous release receipt may still replay after revocation. It does not publish again.

## Authority and privacy

Only a school administrator with `academic.grading_bands.manage` can save historical rules. Confirming enrollment requires school administrator status and `academic.report_cards.publish_final`. Certification and release use the existing report authority checks, including #282's separate section-head certification and publication permissions, class scope and restrictions. The read-only diagnostics accept report preview authority. Every write is audited with the actor, school and action. The reason or provenance is kept on the restricted receipt linked to the audit event, not copied into the audit summary or report. Use a short source reference, not student names, attachments or sensitive notes.

Certification does not give a family access. After release, the portal still checks school and linked-family access and reads only the pinned issued copy. Existing restrictions on archived portal identities and records still apply. The report contains no recovery diagnostics, source references or review keys.

## Storage and blocked cases

The new school-owned tables hold a grading snapshot per session and term (`historicalReportGradingPolicies`), confirmed enrollment and subjects per student and term (`historicalReportEnrollments`), and reviewed write receipts (`historicalReportRecoveryReceipts`). The receipt and audit event are written with the change in one transaction. Assessments, current enrollment, live grade bands and existing issued reports stay unchanged. There are no new fields or indexes on existing tables.

Missing scores, conflicting classes or schools, stale recorded grades, mismatched issued reports and unresolved prior exclusions stop recovery. Neither confirmed evidence nor issued cards can be edited through this workflow. Escalate discrepancies to the school before any separate correction. To hide a released class again, use the existing audited `revokeClassRelease` operation. It leaves issued copies intact.

The first recovery workflow does not cover narrative reports, midterm CA, partial waves, scheduled release or grouped-subject reports that need original aggregation rules. Cumulative reports must have their required earlier results. A recorded term grade cannot be substituted for an annual grade. Classes larger than the normal 80-student atomic release limit are blocked. The normal active-period endpoints keep their existing guards.

## Verification

`historicalRecovery.integration.test.ts` uses synthetic data to exercise staff review, scope changes, conflicts, replay, certification, release, revocation and linked guardian access. No deployment or production data is needed to run it.
