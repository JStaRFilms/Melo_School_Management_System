# Bulk report-card certification

[Bulk certification][issue] lets authorized school staff preview an active class roster and save final copies of the graded reports that are ready. Certification does not publish to families. Existing single-student certification, recertification and Class Result Release remain separate.

[issue]: https://github.com/JStaRFilms/Melo_School_Management_System/issues/163

## In Admin

Open **Academics → Report Cards**, choose an active class, session and term, then open **Review bulk certification**. The preview shows eligibility, blockers and reports that are already certified. Check the reports on the current page and choose **Review selected**. No report is certified until you confirm and the server returns an outcome. If confirmation fails, **Retry confirmation** sends the same reviewed selection. If a report changed during review, return to the preview and review it again.

The preview counts only its current page. Go to the next page to review more students, even if a page has no reports. Each confirmation covers at most eight reports. Open a blocked learner’s report to check what needs attention.

## API contract

Use `api.functions.academic.bulkReportCertification` in Admin. Both APIs require a school staff account with `academic.report_cards.publish_final` and the selected school, class, session and term. Teachers also need access to the class. The first release handles only an active, unarchived class, session and term; use existing workflows for historical reports, narrative reports and corrections.

1. Call `previewClassCertification({ schoolId, classId, sessionId, termId })`. Pass each `nextPage` back as `page` until it is `null`, even if an intermediate page has no rows. The server pages current class records first, then students placed by promotion. Show ready, already-certified and blocked students separately. Use the names and count of the checked ready rows in the confirmation. Already-certified rows have the issue time and issuer. Blocked rows are not selectable.
2. Use `blockers` and, where provided, `missingScores` and `missingPrior` to offer the relevant authorized links. `missing_scores` can link to Score Entry for the supplied subjects, `missing_prior_scores` to Historical Backfill, and `grading_policy` to Grading Bands. For `report_unavailable` or a record conflict, link to the individual report review. Keep the same school, class, session and term when navigating.
3. After confirmation, send the reviewed `studentId` and `reviewedKey` for selected ready students to `certifyClassReports`. Submit at most `maxBatchSize` students per call. Split larger selections into sequential calls with distinct idempotency keys and show the result per student. Retry a request with the identical selection and key, not a new key. Authorized staff can recover committed outcomes even after the period closes or scoring is locked. A batch that fails before it commits certifies none of its rows.
4. Display `certified`, `already_certified`, `changed` or `blocked` as returned. For changed or blocked rows, refresh and ask for review again instead of silently resubmitting. Do not display any result as published or notify families.

## Data flow and schema

The preview reads the existing active-class roster and report builder without writing. It returns a digest of the reviewable contents and the stable media references that would enter the issued copy. At submit, the server rechecks school and class access, enrollment, grading policy, completeness and issued-report state. It compares current content with each key and uses the same initial snapshot and audit writer as single-student certification. One student's expected blocker does not prevent other ready students in the batch from being certified. The existing result-read budget and the eight-student write cap bound each request.

`reportCardCertificationBatches` in `packages/convex/schema/v2BulkCertification.ts` stores the school, actor, request key, intent digest and exact per-student outcomes. The receipt, snapshots and audit events commit together. The key is school-scoped, and a different actor, class, period or selection cannot reuse it. The table has no backfill and is registered for tenant purge and demo reset. No publication records change. To correct an issued copy, use the existing recertification review; do not edit or delete the snapshot.
