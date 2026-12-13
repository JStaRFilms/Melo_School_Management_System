# Gate attendance (Melo V2)

`/gate` gives school guards a separate workspace for finding a student by first name, checking their face, and recording arrival or departure. It uses the approved [Gate · Attendance design](https://doop.design/c/yDCUiwC-AF?page=R2-Afr0aLe). QR scanning and `/ops` are not part of this release.

## Access and data flow

- The canonical workspace registry admits an active, permission-managed branch member with `gate.scan` when `gateAttendance` is enabled. Gate-only accounts land on `/gate`; the workspace has no Admin navigation. Convex checks access again for roster reads, attendance writes, and contact reveals.
- The roster returns first name, photo URL, class, clearance, contact availability, and the identifiers needed for attendance. It does not return financial details. Staff with `gate.reveal_contact` can request a last name or an emergency contact online. The server verifies the re-entered password and records the reason and disclosure in `auditEvents`. Revealed details are not saved to the roster, browser storage, or attendance queue.
- The roster and queue are stored in IndexedDB by school, branch, signed-in session, and device. An open Gate workspace can use a saved roster during a connection loss. At 12 hours it warns; at 24 hours it hides saved clearance but still allows recording attendance. A cold start needs an online access check. The cache is cleared on sign-out, branch switch, or loss of Gate access. Unsynced attendance is removed with that cache, so sync it before signing out or switching branches.
- Each capture is saved locally first, with its original timestamp and a unique event ID. Gate replays up to 25 at a time when connected, before renewing the roster lease. Only a recorded or duplicate server response confirms attendance. Conflicts are reported separately and are not replayed.

## Storage

No Convex schema changes. The UI uses existing `gateRosterLeases`, `gateEvents`, `attendanceDaily`, `gateParentNotices`, and `auditEvents`. The Gate backend uses each branch's school record ID for both school and branch in this workspace.
