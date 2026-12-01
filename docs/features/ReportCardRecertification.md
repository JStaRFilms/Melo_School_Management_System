# Graded report recertification

Staff can compare a certified graded report with saved records, edit draft comments, and issue a replacement. Class release checks that every included report is current, flags outdated copies with changed areas, and links staff directly to the live preview and re-certification workflow.

## Staff review and family visibility

- `getStudentReportCardCertificationState` uses the report preview permission and access to the issued class. Review and draft comment edits stay available while the session and term are active and the period, class, and student are unarchived. The term's calendar end date does not close this window. A scoring regrade lock or narrative report mode blocks corrections.
- The review key is a SHA-256 digest of normalized report content. Media references and URLs, generation timestamps, and policy saves with identical bands do not change it. Earlier scores count when they affect a cumulative report.
- `recertifyStudentReportCard` checks the reviewed report and publication IDs, the live review key, the student's admission number, and a private reason. Staff need final-publication permission and access to the issued class. Once a class is released, only a school admin can replace a report. Releases must be unpaused, the report must already be included, and the admin must acknowledge that families will see the replacement.
- Before release, an outdated report or a report whose freshness cannot be verified blocks release unless it is excluded under the existing roster rules. Readiness and release share one read budget for roster evidence and live calculation. If the roster itself cannot be verified, release requires reconciliation. Active released rosters show drift as separate information; inactive or archived releases skip live checks.
- Portal reads only the report pinned by a valid frozen inclusion, and only if that report is the active revision. It never falls forward to a different copy or returns staff amendment reasons.

## Convex data

`issuedReportCards` stores optional revision numbers, links in both directions, and a private amendment reason. Legacy rows without links or a revision number are revision 1. Readers accept at most 25 snapshots per student, session and term. They fail closed on conflicting schools or classes, missing or duplicate active copies, or a broken chain. Storage ownership checks still see every revision.

Draft comments write only to `reportCardComments`. A replacement inserts a new snapshot and links its predecessor in the same transaction. If the report was already released, that transaction also updates `classResultPublicationStudents` to point to the replacement, preserves the original released pointer, and increments the amendment count. The class publication, roster membership, counts, and release time stay unchanged. The audit event records old and new revision IDs and numbers without the private reason.
