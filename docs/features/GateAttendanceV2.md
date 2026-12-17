# Gate attendance (Melo V2)

`/gate` gives school guards a separate workspace for finding a student by first name, checking their face, and recording arrival or departure. It uses the approved [Gate · Attendance design](https://doop.design/c/yDCUiwC-AF?page=R2-Afr0aLe). QR scanning and `/ops` are not part of this release.

## Access and data flow

- The canonical workspace registry admits an active, permission-managed branch member with `gate.scan` when `gateAttendance` is enabled. Gate-only accounts land on `/gate`; the workspace has no Admin navigation. Convex checks access again for roster reads, attendance writes, and contact reveals.
- The roster returns first name, photo URL, class, clearance, contact availability, and the identifiers needed for attendance. It does not return financial details. Staff with `gate.reveal_contact` can request a last name or an emergency contact online. The server verifies the re-entered password and records the reason and disclosure in `auditEvents`. Revealed details are not saved to the roster, browser storage, or attendance queue.
- The roster and queue are stored in IndexedDB by school, branch, signed-in session, and device. An open Gate workspace can use a saved roster during a connection loss. When 12 hours or less remain it warns. At expiry (24 hours at most, or the next fee milestone if sooner), it hides saved clearance but still allows recording attendance. A cold start needs an online access check. The cache is cleared on sign-out, branch switch, or loss of Gate access. Unsynced attendance is removed with that cache, so sync it before signing out or switching branches.
- Each capture is saved locally first, with its original timestamp and a unique event ID. Gate replays up to 25 at a time when connected, before renewing the roster lease. The server accepts new queued captures up to 24 hours old, with one minute of future clock skew. Direct online writes use server time for attendance. Only a recorded or duplicate server response confirms attendance. A retry of an already recorded event still succeeds after the capture window if it matches the original event and the guard still has access. Conflicts are reported separately and are not replayed.

## Fee clearance milestones (#244)

Finance staff with reporting access can see `/billing/clearance`. Staff with fee-plan management access can also preview and save a dated schedule for a term. Dates start at midnight West Africa Time. Saving a preview creates an audited revision; to undo a change, preview and save the prior schedule or disable the policy. There are no default thresholds. The current roster counts are separate from attendance and are withheld if the bounded read cannot cover the full school.

Gate uses only the newest enabled schedule for the active term. Until a milestone starts, clearance is `Cleared`. Once it starts, clearance compares posted payments to issued net term fees after discounts and waivers. Currency totals are evaluated separately. Drafts, cancelled invoices, documented arrears, other terms, unallocated payments and separate provider fees do not count. A dispute changes clearance when its payment is reversed in the ledger. Zero net fees are `Cleared`; an unreadable or truncated billing history at a positive threshold requires review. A Hold calls for Accounts review, never automatic denial of entry, exams, or attendance. Fee details stay in Finance.

A connected Gate refreshes when a new policy revision invalidates its lease. A disconnected device cannot receive unscheduled changes; it stops showing cached clearance no later than its issued expiry. Neither a policy change nor a retry rewrites prior attendance.

### Fee clearance Admin browser acceptance

On isolated synthetic QA, choose a term at `/billing/clearance`. Confirm the saved schedule marks In effect and Next, and that the minimum and student counts are presented separately. Confirm unavailable counts are not shown as zero. Check that the schedule stacks before the status panel on a phone. With fee-plan management access, open Edit schedule, add or remove a milestone, review, then cancel and confirm the saved policy is unchanged. For an authorized save test, use an isolated term and reopen to confirm persistence. A Finance viewer without fee-plan management must not be offered Edit schedule. Gate behavior and its data projection are unchanged.

## Storage

`feeClearancePolicies` stores school- and term-scoped revisions, including the schedule, author, version, and idempotency key. `gateRosterLeases` stores the issued expiry and policy revision when present; both fields are optional for older leases. Attendance continues to use `gateEvents`, `attendanceDaily`, `gateParentNotices`, and `auditEvents`. The Gate backend uses each branch’s school record ID for both school and branch.
