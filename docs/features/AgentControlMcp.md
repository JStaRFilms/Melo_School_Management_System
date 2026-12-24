# Agent Control MCP

[Agent Control #151](https://github.com/JStaRFilms/Melo_School_Management_System/issues/151) gives external agents scoped access to school context and lets them submit reviewed change sets. Staff use **Operations → Agent Control** in Admin to review those changes and manage connections. The [Class Cover pilot](V2AgentClassCover.md) is unchanged.

## Use Agent Control in Admin

- **Change Sets** shows pending proposals and history for the selected school. Review the operation breakdown and any score warnings before approving or rejecting. An outdated preview blocks approval. If there is a rollback snapshot, **Undo batch** opens a fresh check for newer work before you can confirm. An invoice reduction goes to Finance for a separate decision. A fee plan draft is saved inactive. Neither action changes a balance.
- **Agent Tokens** lists tokens you can manage, including revoked ones. Issue a token with just the scopes the agent needs. The full value appears only in the setup sheet and disappears when you close it or leave the workspace. If connections are off, authorized staff can still list and revoke their tokens. Only the proprietor can choose automatic reversible changes.
- **Activity** lists agent and reviewer actions for the selected school. It requires the branch audit capability and Operations audit access. The feed shows safe summaries, not token values or tool arguments.

The Admin route requires a managed school membership and an Agent Control capability. A read-only Convex query supplies the connection flag, proprietor status, and permissions for issuance and activity. Decisions and token actions still go through their existing preview and write endpoints. This Admin screen adds no tables, fields, indexes, or money writes.

## Browser acceptance

Use an isolated synthetic school with a proprietor, a delegated reviewer without Operations audit access, and pending, applied, and blocked-undo change sets. Do not run these writes against a live school.

1. Open Agent Control from Operations and page search. Switch schools and confirm the inbox, tokens, and Activity show only the selected school. A Gate- or Ops-only account cannot open Agent Control.
2. In light and dark mode, review a scored subject change on desktop and phone. Confirm a stale preview disables approval but allows rejection. Approve an eligible synthetic batch and reopen History to confirm it applied. Undo it, then confirm a different batch with newer changes stays blocked. For a synthetic finance proposal, confirm approval only hands off the request and does not change the balance.
3. Check that the delegated reviewer cannot choose automatic changes or read Activity. As proprietor, issue a short-lived synthetic token, confirm the reveal is gone after closing, and revoke it. Do not capture the token in evidence. Confirm the revoked token shows in the list and the action appears in Activity.

Component and Convex tests cover these interactions and permissions locally. They do not prove authenticated browser layout or deployment behavior.

## Connect a client

Use the HTTPS Convex **site** URL, not the `.convex.cloud` client URL: `https://<deployment>.convex.site/api/v2/mcp`. Set `MELO_MCP_URL` to that URL and store the copy-once `MELO_MCP_TOKEN` in your client's secret store or launch environment. Don't paste a token into chat, commit it, or put it in a URL. Give the client only the scopes it needs. Review where the client retains tool output before sending student or family records to it.

| Client | Streamable HTTP setup |
| --- | --- |
| Takomi Code | In MCP server settings, add `melo` as a Streamable HTTP server. Enter the endpoint and configure the `Authorization: Bearer …` header through the client's secret configuration. Use stdio if the installed version cannot set the header. |
| Claude Code | With both environment variables available to the client, add an HTTP server. For a project `.mcp.json`, use `{"mcpServers":{"melo":{"type":"http","url":"${MELO_MCP_URL}","headers":{"Authorization":"Bearer ${MELO_MCP_TOKEN}"}}}}` so only references are stored. |
| Codex | In its MCP configuration, set `[mcp_servers.melo]` with `url = "https://<deployment>.convex.site/api/v2/mcp"` and `bearer_token_env_var = "MELO_MCP_TOKEN"`. |
| Cursor | In user MCP settings, add a server with `url: "${env:MELO_MCP_URL}"` and `headers: { "Authorization": "Bearer ${env:MELO_MCP_TOKEN}" }`. |

For clients with only stdio support, set the command to `node` and its sole argument to the absolute path to `packages/mcp/stdio.mjs` in this checkout. Launch the client with both environment variables available and configure it to pass them through to the process. Codex, for example, accepts `env_vars = ["MELO_MCP_URL", "MELO_MCP_TOKEN"]` alongside `command` and `args`. The bridge requires Node 20 or later. It sends one HTTP POST per input line, discards HTTP `202` notification responses and writes only JSON-RPC messages to stdout. It refuses plaintext HTTP and redirects.

The endpoint uses stateless Streamable HTTP with JSON responses. It negotiates `2025-03-26` by default and accepts `2024-11-05` on initialization. It does not open an SSE stream, create an MCP session or support JSON-RPC batching. After connecting, run `tools/list` to see what the credential can access today.

## Credential lifecycle and privacy

- Convex serves `404` and blocks issuance unless `MELO_AGENT_MCP_ENABLED=true`. Listing and revocation remain available to authorized users while off.
- Preview with `agentControlCredentials.previewIssueMcpCredential`, then call `issueMcpCredential` with the same intent and an idempotency key. A repeat returns the same ID and expiry but no token. If you lose the token, revoke the credential and issue a new one. Use `previewRevokeMcpCredential`, `revokeMcpCredential` and `listMcpCredentials` to manage credentials. Operators manage their own; the canonical school proprietor can list and revoke school credentials.
- Credentials last 1 to 2160 hours. New credentials default to `approval_required`. Only a canonical proprietor may select `auto_apply_reversible`. Loss of proprietor status disables those credentials.
- A branch is a Melo school workspace. Tokens never span a group or pick a school from tool arguments. Convex checks the issuing identity, person, managed membership and live capabilities on every authenticated request. Scope grants alone never authorize a tool. `operations` is reserved for later tools. Gate-only accounts cannot issue a usable credential.
- The student summary and class roster omit all fee fields unless the credential has `finance` scope, the issuer can view finance reports and the billing module is enabled. No tool returns guardian contact details, sponsor records, raw scores or credential data. Pending approvals omit amounts, invoice IDs and free-text reasons.
- Issuance is limited to five per hour and requests to 30 per minute, per person and school across tokens. Audits identify the school and credential but use fixed summaries; they do not contain raw arguments, results or bearer tokens. Requests with unknown tokens cannot be attributed to a school's audit log.

## Read limits

Continue paginated reads until `nextCursor` is null, including after an empty filtered page. Some nested results have their own completeness flag. A null count means that the tool could not produce a reliable count within its read limit. Billing summaries are page totals; add them by currency across the term's pages. Fee plans are shown through their applications to the selected term, or across the selected session when it has no active or specified term. For NGN, `amountMinor` fields are integer kobo.

| School setup read | Scope and capability | Result |
| --- | --- | --- |
| `list_academic_periods` | `read` or `academics` + `academic.classes.manage` | Up to 15 sessions per page, with dates, active and archived flags, and up to 16 terms per session (`termsComplete`). The current session, term and assessment editing state are reported independently of the page. |
| `get_class_roster` | `read` or `people` + `enrollment.intakes.manage` | Up to 20 non-archived students for `classId`, with name, admission number, enrollment status and linked household. Current-term fee totals also require the `finance` scope, `finance.reports.view` and billing access. |
| `list_households` | `read` or `people` + `enrollment.intakes.manage` | Up to 20 households per page with the count of linked non-archived students and up to 20 guardian names and relationships. A null count or `guardiansComplete: false` means the tool hit a read limit. No addresses, contact details or payments are returned. |

`check_subject_score_impact` counts affected students once, then breaks them down by class and term. A recorded zero is a score. A positive hit calls for a human decision; the listed options make no change. When `complete` is false, any counts are lower bounds. `review_incomplete` means the tool hit a read limit without finding evidence. Narrow the period or class and retry; never treat an incomplete or filtered check as clearance to deactivate a subject school-wide.

## Change sets

| MCP tool | What it does |
| --- | --- |
| `preview_change_set` | Dry-runs up to 25 operations. Returns per-operation outcomes, scored-student counts, blocking conflicts, whether the change can be undone or applied automatically, and a `previewDigest`. |
| `submit_change_set` | Takes the same `operations`, `previewDigest`, a `title`, and an `idempotencyKey`. A replay of the same request returns the existing change set. `conflict` means the operation is blocked. `stale_preview` means the records changed and the agent must preview again. |
| `list_change_sets` | Lists visible change sets in the credential's school. Follow `nextCursor` even after an empty page. |
| `get_change_set` | Returns the status and impact summary of one visible change set. |

Use a short title and omit names, identifiers, payment details, and secrets from free text. MCP change set reads do not return underlying operations. Finance summaries redact amounts and Finance free text unless the credential has `finance` scope and the issuer can view finance reports.

The default is `pending_approval`. A school member with the relevant permissions can approve or reject in Admin. An `auto_apply_reversible` credential can apply an eligible batch immediately, but only while its issuer is still a proprietor. Moving scores, proposing a reduction, drafting a fee plan and enrolling a student always require human approval. An agent cannot grant sign-in access, change permissions or submit a delete operation.

- `deactivate_class_subject` and `reactivate_class_subject` change an existing offering without deleting it. If students already have scores, `keep_scores` keeps them in place, `skip` leaves the offering untouched, and `move_scores` requires a destination offering in the same class. The preview blocks a move if existing scores would collide. Only unpublished drafts in the active, editable term can move. A scan that hits its read limit never clears a change. Review those records in Admin.
- `assign_subject_teacher` and `upsert_staff_subject_assignment` update the offering and its teacher assignment. Include multiple `upsert_staff_subject_assignment` operations for a staff assignment batch. Teachers must already have active school memberships. `assign_class_form_teacher` updates both the class and its active session.
- `propose_invoice_reduction` takes a positive whole-kobo `amountMinor` and a `reason`. Submit it on its own. Approving the change set files a version-bound fixed discount request in Finance. `applied` means the handoff succeeded, not that any money moved. A different Finance reviewer must approve posting through the existing ledger workflow. Reversals stay in Finance.

### School setup operations

| Operation | Input and review rules | Undo |
| --- | --- | --- |
| `create_subject` | `name`, `code`; uses `academics` and `academic.subjects.manage`. Name and code checks ignore case and extra spaces. An identical active subject is skipped. | Removes the new subject only if it is unchanged and unused, including by offerings, scores, assignments, timetables and subject groups. |
| `create_class` | `name`, `level`, optional whole-number `capacity` (at least 1); uses `academics` and `academic.classes.manage`. The name and level must be unique together. Capacity applies to the school's active academic session at review. | Removes the unused class and its unchanged initial seat limit. Linked records, including students, class subjects, form teachers, timetables or bills, block Undo. |
| `create_class_subject_offering` | `classId`, `subjectId`; uses `academics` and both class and subject management capabilities. The class and subject must already exist and be active in the same school. Use `reactivate_class_subject` for an inactive link. | Removes the unused offering. Scores, assignments and timetable use block Undo. |
| `create_fee_plan_draft` | `name`, `currency` (`NGN` or the school's configured billing currency), `lineItems` (1–25 items with `label`, positive whole `amountMinor`, optional `category` and `isOptional`); uses `finance` and `finance.fee_plans.manage`. Approval saves an inactive template without applying it to any class or creating bills or ledger entries. Reviewers without `finance.reports.view` do not see its name or item details. | Removes the unchanged inactive draft only if no application or bill uses it. |
| `create_student_record` | `name`, `admissionNumber`, `classId`, optional existing `familyId`; uses `people` and `enrollment.intakes.manage`. The preview checks for assigned or repeated numbers and counts the whole batch against current seats, including reserved offers. Schools with an admission-number policy must use Admin for governed numbering. Approval creates an active student and a student profile without sign-in access. | Removes the unused student and its profile. Bills, scores, attendance, Gate activity or other linked records block Undo. Enrollment history is kept, the period is closed and the admission number is not reissued. |

Submit the classes and subjects first. After they are applied, use their IDs for offerings or student records in a new change set. When Melo cannot verify uniqueness or prove a record is unused within the read limit, it blocks the action rather than guessing.

`agentControlChangeSets` provides `listChangeSets`, `getChangeSetDetail`, and `listAgentAuditEvents`. Approval, rejection, and undo each have a `preview*ChangeSet` query and a mutation that takes an idempotency key. The inbox shows whether a snapshot is available. The detail and Undo preview check for newer work and explain why Undo may be blocked. For time-sensitive checks, pass the review time in `asOf`. The mutations always use server time. Undo restores changed records and removes unused records created by the batch in one transaction, or changes nothing. The activity feed requires branch audit access for Operations.

## Convex data flow

The HTTP endpoint checks live access and consumes quota before running a tool. `agentMcpCredentials` stores the digest of the bearer, its display prefix, issuer, scopes, expiry, and revocation metadata. Plaintext is returned only when a credential is first issued. `agentChangeSets` stores the typed operations, reviewed impact, decision, and, for reversible changes, a bounded snapshot of the fields to restore and any records to remove. Apply and undo check record state and write atomically. Both tables are school-owned and included in tenant purge and demo reset. The setup changes add variants to the operation and undo validators; they add no tables or indexes. The existing class seat capacity, billing and enrollment tables store applied records. No deployment configuration changes are included here.
