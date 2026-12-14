# Midterm / CA-only reports

The teacher score sheet still stores numeric exam scores. It now distinguishes a blank exam from a mark of zero. Admin can configure and certify a midterm report, then release it to the same families who will later receive a separate full-term report. Nothing in this backend change adds a tab or changes the existing full-term Portal page.

## Frontend API contract

All paths below start at `api.functions`. `ReleaseKind` is `"midterm_ca" | "full_term"`. Omit `releaseKind` to use the existing full-term lane. Existing responses are unchanged except for optional metadata and the additive readiness summary.

### Score entry

- `academic.assessmentRecords.upsertAssessmentRecordsBulk`: each item in `records[]` accepts `examScoreEntered?: boolean`. Keep sending the required numeric `examRawScore`. Send `false` for blank, which stores raw and scaled exam scores as `0`, or `true` for a scored zero. Omitting the flag means entered.
- `academic.assessmentRecords.getExamEntrySheet`: `roster[].assessmentRecord` can include `examScoreEntered`. Treat a missing row or `false` as blank and a legacy row with no flag as entered.

### Term settings

The `academic.midtermReportSettings` functions require school admin access and the grading-policy capability. `schoolId` is optional and `termId` is required.

| Call | Additional args | Returns |
| --- | --- | --- |
| `getMidtermReportSettings` | None | `{ settings, activeCaSlots, isCustomized }` |
| `previewMidtermReportSettings` | `settings: Partial<MidtermReportSettings> \| null` | `{ before, after }` with resolved settings |
| `saveMidtermReportSettings` | `settings: Partial<MidtermReportSettings> \| null`, `idempotencyKey: string` | `{ replayed, settings }`; `settings` is `null` after reset |

`MidtermReportSettings` contains `includedCaSlots: ("ca1" | "ca2" | "ca3")[]`, `midtermGradingMode: "scaled_100" | "raw_ca_only"`, `reportTitle: string`, and `reportSubtitle?: string`. The save replaces settings, rather than merging with a previous save. Use `null` to reset. Defaults are all active slots, `raw_ca_only`, and `Midterm / CA Progress Report`. If a later session scoring change deactivates a saved slot, reports use the remaining active slots or all active slots if none remain.

### Preview, certification and release

- `academic.reportCards.getStudentReportCard`, `getClassReportCards`, `getIssuedReportScoringWarning`, `getStudentReportCardCertificationState`, `certifyStudentReportCard`, and `recertifyStudentReportCard` accept optional `releaseKind` alongside their existing args. Pass the same kind for preview and certification.
- `academic.bulkReportCertification.previewClassCertification` accepts `{ schoolId, sessionId, termId, classId, releaseKind?, page?, pageSize? }` and returns the existing `{ rows, nextPage, maxBatchSize }`. Pass ready rows as `selected: { studentId, reviewedKey }[]` to `certifyClassReports` with the same tuple and `idempotencyKey`. Returns `{ replayed, outcomes }`.
- `academic.resultPublication.getClassReadiness` accepts `{ schoolId?, sessionId, termId, classId, releaseKind? }`. Its existing result adds `examCoverageSummary`, which is `null` for midterm and for old frozen releases without coverage. Otherwise it is `{ totalStudents, totalExams, examsEnteredCount, examsBlankCount, status, subjects }`. Each subject is `{ subjectId, subjectName, totalStudents, examsEnteredCount, examsBlankCount, status }`. `status` is `none_entered`, `partial`, or `complete`. Class-level exam counts are student–subject pairs. An unscored subject still has the existing certification rules; exam coverage is never a separate certification or release gate.
- `academic.resultPublication.releaseClassResults` adds `releaseKind?` and `acknowledgeIncompleteExams?: boolean` to the existing tuple, `reviewedKey`, `confirmation`, and optional scheduling and notification args. It returns the publication document. The optional acknowledgment is recorded with the coverage count in the audit event. The existing preview key and active-publication check make normal retries safe. Cancellation, revocation, release selection, exclusion/restore, individual release review/release, and `listReleasedClasses` accept the same optional kind. Cancel or revoke the selected kind only.

Midterm cards carry `releaseKind: "midterm_ca"`, `excludesFinalExam: true`, and their resolved midterm settings at the top level. Subjects have `caEarned`, `caMax`, `scaledPercentage`, and `examScore: null`. Unselected CA columns are `null`. In raw mode `total` is `caEarned`, `scaledPercentage` is `null`, and there is no grading policy or letter grade. In scaled mode `total` is `scaledPercentage` and the letter grade comes from the school's grading bands. Umbrella subjects combine each CA slot across their components, weighted by relative contribution for fixed-contribution subjects. Midterm reports never use annual totals or overrides.

### Family Portal

`portalResultViews.getReleasedTermReportCards({ studentId, sessionId, termId })` returns `{ midtermCa: ReportCard | null, fullTerm: ReportCard | null }` for the student or a linked parent. Each non-null report is an exact released snapshot with explicit `releaseKind` and `excludesFinalExam`. A missing, unreleased, revoked or ambiguous lane returns `null`. To list historical midterms, call `portal.listSessionResults({ studentId, sessionId, resultKind: "end_of_term", paginationOpts, releaseKind: "midterm_ca" })`. Graded rows in that response include `releaseKind`, `excludesFinalExam`, `reportTitle`, and a report link with `releaseKind=midterm_ca`. The default history, view receipts, and reminders continue to refer to full-term reports. Wire the new query in the Portal before using midterm release notifications for families.

## Storage and rollout

`academicTerms.midtermReportSettings` stores the optional term override. `midtermReportSettingRequests` stores school-scoped replay receipts and is covered by tenant purge and demo reset. `assessmentRecords.examScoreEntered`, release and exclusion kinds, and snapshot metadata are optional fields. `classResultPublications` freezes the full-term coverage summary and any acknowledgment. Certification uses the existing rows and revision chain per kind; family access uses the publication's frozen student and report IDs. No existing table gains an index, and no backfill is required.
