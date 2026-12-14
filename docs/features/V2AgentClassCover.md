# V2 Agent Control: Class Cover pilot

[Issue #151](https://github.com/JStaRFilms/Melo_School_Management_System/issues/151) starts with one operation: an external tool can propose a substitute for an absent teacher. Only a signed-in Melo user with the timetable capability can accept the proposal. This is an HTTP pilot, not a general MCP server. It cannot browse a school, edit a timetable directly, change permissions, or access payroll or safeguarding data.

## Admin workflow

Open Academics → Cover Assistant. The workspace uses the selected school and requires a managed membership with `academic.timetables.manage` and the Monday Ops module. The pending queue reads the exact dated lesson and proposal details from school-scoped queries. Approving or rejecting requires a written reason and a server preview. With the pilot off, staff can reject pending proposals and revoke credentials, but cannot approve proposals or issue credentials.

The credential drawer shows a new secret only until staff dismiss it or leave the workspace. It does not save the secret to browser storage. The UI does not accept plain-language prompts or trigger external proposals.

## Frontend handoff

- Credential management uses `agentCoverCredentials.previewIssueCredential`, `issueCredential`, `listCredentials`, `previewRevokeCredential` and `revokeCredential`. It requires `academic.timetables.manage` in a managed membership. The server shows the bearer token only on first issue. A retry returns the credential ID and expiry but not the token. If the first response is lost, revoke that credential and issue a new one. Do not retain tokens in browser history, client telemetry or a conversation transcript.
- The school review queue uses `agentCover.listProposals`, `previewReviewProposal` and `reviewProposal`. Show the exact slot and substitute, any conflicts, and credential expiry. Preview does not update the timetable. On approval, the server rechecks the credential, the issuer's current identity and permission, the class's subject offering, absence, conflicts and exact slot version. An expired or stale proposal can still be rejected. A rejected request never changes the timetable.
- Approval is not a permanent teaching assignment. Undo it with the existing `classTimetable.previewAssignCover` / `assignCover` flow, passing `coverTeacherId: null` and the current slot version.

## External request contract

`POST /api/v2/agent/class-cover` accepts `Authorization: Bearer <credential>` and `Content-Type: application/json`. The scheduler supplies the slot ID, slot version and substitute ID. Requests cannot set a school ID or other extra fields. Preview takes `kind: "preview"`, `slotId`, `expectedSlotVersion`, and `coverTeacherId`. To file a proposal, use `kind: "propose"` and add a unique `idempotencyKey`. A proposal result is `pending` until a human decides. Reuse an identical proposal request to retrieve its current status. The API returns no names, contact details or schedule details beyond the targeted IDs and conflicting slot IDs.

## Data flow and schema

`schema/v2AgentCover.ts` adds two school-owned tables. `agentCoverCredentials` stores a SHA-256 digest of a random 256-bit bearer token, the issuing membership and expiry, never the token itself. `agentCoverProposals` stores the credential reference, exact slot version and substitute, plus the human decision. Both tables are registered for tenant purge and demo reset. Approving a proposal uses the same timetable checks and write as manual cover assignment. It records the decision and the timetable change in one transaction.

Credentials expire after 24 hours. Issuing another credential does not reset rate limits. Calls that reach business validation with an active credential append an audit event, including denied or replayed requests. Unknown or revoked tokens get a generic unauthorized response. Rate-limited calls return `429` without growing the tenant audit log. Neither the raw token nor the request body is written to audit events.

## Rollout

`MELO_AGENT_COVER_ENABLED` is off unless explicitly set to `true` in the Convex environment. Issue and external requests stay disabled by default, and disabling also blocks pending approvals. Review and test credential handling and the human approval UI on synthetic data before enabling this in any shared environment. This branch does not configure or enable a deployment.
