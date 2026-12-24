# Bulk certification and partial class release

Backend contract for [#163][cert] (bulk report-card certification) and [#143][release] (publish ready reports without excluding pending students). The Admin UI will follow in a separate PR once the Class Release design is approved. Nothing here is deployed.

[cert]: https://github.com/JStaRFilms/Melo_School_Management_System/issues/163
[release]: https://github.com/JStaRFilms/Melo_School_Management_System/issues/143

## Bulk certification (#163)

The bulk certification backend already exists on `v2`. See [BulkReportCardCertification.md](BulkReportCardCertification.md). It meets the #163 requirements, so this work adds no second certification path:

| Requested | Existing API in `functions/academic/bulkReportCertification.ts` |
| --- | --- |
| Class readiness grouped as already certified, ready or blocked | `previewClassCertification` returns `already_certified` (with `issuedAt`, `issuedByName`), `ready` (with `reviewedKey`) and `blocked` (with `blockers`, `missingScores`, `missingPrior` for deep links) |
| Dry run of a selection | The same preview. Each ready row's `reviewedKey` binds the reviewed content |
| Bulk certify with idempotency and per-student outcomes | `certifyClassReports` returns `certified`, `already_certified`, `changed` or `blocked` per student. `(schoolId, idempotencyKey)` replays return the stored outcomes |
| Capability | `academic.report_cards.publish_final`, the same capability single-student certification uses |

Both paths write through `insertInitialCertification`, so snapshots and per-student `report_card.certify` audit events match single-student certification. Bulk certification never publishes.

This PR adds one `report_card.certify_batch` audit event per committed batch. It records the actor, the batch receipt and counts. Replays do not add another event.

## Partial class release (#143)

### States

`previewPartialClassRelease` puts every roster student in exactly one state:

- `published`: included in this term's active release. Families can see the frozen report. It is never rewritten by a later wave.
- `ready_to_publish`: certified, current against live records, with valid enrollment evidence. It can be selected.
- `pending`: not finished. It stays visible as pending and is never excluded automatically. `needsReview: true` means the blocker is disputed roster, enrollment or report evidence. These are the #142 gates, for example `evidence_missing` or `enrollment_unverified`. Those students can't be published until the evidence is resolved. `needsReview: false` covers `not_certified`, `certification_outdated` and `freshness_unverified`.
- `excluded`: a manual or policy exclusion frozen by the first wave, or by an unreleased roster's existing exclusion rules. Only the existing exclusion flow creates exclusions.

### API (`api.functions.academic.resultPartialRelease`)

1. `previewPartialClassRelease({ schoolId, sessionId, termId, classId, releaseKind?, studentIds? })` requires `academic.report_cards.preview`. It returns:
   - `rows`: name, admission number, `state`, `reason`, `reasonCode`, `needsReview`, `certifiedAt`, `releasedAt`
   - `selection`: one `disposition` per requested student (`will_publish`, `already_published`, `pending`, `excluded`, `not_on_roster`)
   - `counts`: `publishedCount`, `readyCount`, `pendingCount`, `excludedCount`, `needsReviewCount`, `publishNowCount`, `remainPendingCount` (`pending` plus unselected `ready_to_publish`)
   - `waves`: wave number, time, publisher name, published count and `remainPendingCount` (non-excluded students still unpublished after that wave)
   - `publication`: `releaseMode` `partial` or `full`
   - `unavailableReason` and a `reviewedKey`

   Omit `studentIds` to read status only. Show `publishNowCount` and `remainPendingCount`, with the selected names, in the confirmation.
2. `publishReadyClassReports({ ...tuple, studentIds, reviewedKey, idempotencyKey, confirmation })` requires `academic.report_cards.publish_final`. `confirmation` must equal `PARTIAL_RELEASE_CONFIRMATION`. The server rebuilds the review in the transaction. It rejects the whole wave if the key no longer matches, or if any selected student is not `ready_to_publish`. A key mismatch means a roster state, a selected report or the release changed. Ask the user to review again. Do not resubmit silently.
3. Retry with the same `idempotencyKey` and selection to get `{ replayed: true, ... }`. Using a key for a different request is rejected.

A release is unavailable when a full release is already live or scheduled, releases are paused, nothing is ready, or the period is inactive or archived. Use the existing individual release for students excluded from a full release.

### Data model (widen-only)

- `classResultPublications.releaseMode?: "partial"`. Absent means the existing full release, so existing rows keep their meaning.
- `classResultPublicationStudents.releaseWaveId?`. Absent on every existing inclusion.
- New table `classResultReleaseWaves` in `schema/v2ReportRelease.ts`. Each row stores the publication, wave number, `releasedAt`, publisher user, person and membership, the exact `studentIds` (at most 80, the atomic roster limit), `remainPendingCount` (remaining unpublished non-excluded students after the wave) and the replay key. Rows are never patched. The table is registered for tenant purge, demo reset and schema coverage.

The first wave creates a `released` publication with `releaseMode: "partial"` and freezes policy exclusions the same way a full release does. Each wave inserts one inclusion per selected student with the wave's `releasedAt` and `releaseWaveId`, plus one `result_release.publish_wave` audit event. Earlier inclusions, issued reports and the publication row are never patched by a later wave.

### Parent visibility

All Portal and Admin readers go through `validPublicationInclusion` in `resultPublication.ts`. A wave inclusion is valid only when its publication is partial and released, and its wave row matches the publication, timestamp and student. Legacy inclusions keep the exact timestamp rule, and a legacy-shaped inclusion on a partial publication is rejected. A pending student has no inclusion, so parents see no report, scores or comments. Revoking a partial release hides every wave.

### Related changes

- `getClassReadiness` reads a partial release's frozen rows instead of failing roster reconciliation. It lists published and excluded students only. Use the new preview for pending students.
- A certified student who is still pending in a partial release can be re-certified before their wave. The existing rules for students in a full release are unchanged.

### Not included

- Family email for a wave. Waves don't enqueue parent campaigns.
- Excluding a pending student after the first wave. The existing exclusion flow is blocked while a release is live.
- Waves for inactive or historical periods. That waits on #142.
