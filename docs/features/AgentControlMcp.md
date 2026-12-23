# Agent Control MCP

[Agent Control #151](https://github.com/JStaRFilms/Melo_School_Management_System/issues/151) gives external agents scoped access to school context and lets them submit reviewed change sets. Staff use **Operations → Agent Control** in Admin to review those changes and manage connections. The [Class Cover pilot](V2AgentClassCover.md) is unchanged.

## Use Agent Control in Admin

- **Change Sets** shows pending proposals and history for the selected school. Review the operation breakdown and any score warnings before approving or rejecting. An outdated preview blocks approval. If there is a rollback snapshot, **Undo batch** opens a fresh check for newer work before you can confirm. Approval of a financial change sends it to Finance; it does not change the balance.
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
- The student summary omits all fee fields unless the credential has `finance` scope, the issuer can view finance reports and the billing module is enabled. No tool returns guardian contact details, sponsor records, raw scores or credential data. Pending approvals omit amounts, invoice IDs and free-text reasons.
- Issuance is limited to five per hour and requests to 30 per minute, per person and school across tokens. Audits identify the school and credential but use fixed summaries; they do not contain raw arguments, results or bearer tokens. Requests with unknown tokens cannot be attributed to a school's audit log.

## Read limits

Continue paginated reads until `nextCursor` is null, including after an empty filtered page. Some nested results have their own completeness flag. A null count means that the tool could not produce a reliable count within its read limit. Billing summaries are page totals; add them by currency across the term's pages. Fee plans are shown through their applications to the selected term, or across the selected session when it has no active or specified term. For NGN, `amountMinor` fields are integer kobo.

`check_subject_score_impact` counts affected students once, then breaks them down by class and term. A recorded zero is a score. A positive hit calls for a human decision; the listed options make no change. When `complete` is false, any counts are lower bounds. `review_incomplete` means the tool hit a read limit without finding evidence. Narrow the period or class and retry; never treat an incomplete or filtered check as clearance to deactivate a subject school-wide.

## Change sets

| MCP tool | What it does |
| --- | --- |
| `preview_change_set` | Dry-runs up to 25 operations. Returns per-operation outcomes, scored-student counts, blocking conflicts, whether the change can be undone or applied automatically, and a `previewDigest`. |
| `submit_change_set` | Takes the same `operations`, `previewDigest`, a `title`, and an `idempotencyKey`. A replay of the same request returns the existing change set. `conflict` means the operation is blocked. `stale_preview` means the records changed and the agent must preview again. |
| `list_change_sets` | Lists visible change sets in the credential's school. Follow `nextCursor` even after an empty page. |
| `get_change_set` | Returns the status and impact summary of one visible change set. |

Use a short title and omit names, identifiers, payment details, and secrets from free text. MCP change set reads do not return underlying operations. Finance summaries redact amounts and Finance free text unless the credential has `finance` scope and the issuer can view finance reports.

The default is `pending_approval`. A school member with the relevant permissions can approve or reject in Admin. An `auto_apply_reversible` credential can apply an eligible batch immediately, but only while its issuer is still a proprietor. Moving scores and proposing a reduction always require human approval. There are no operations to create accounts, change permissions, or delete records.

- `deactivate_class_subject` and `reactivate_class_subject` change an existing offering without deleting it. If students already have scores, `keep_scores` keeps them in place, `skip` leaves the offering untouched, and `move_scores` requires a destination offering in the same class. The preview blocks a move if existing scores would collide. Only unpublished drafts in the active, editable term can move. A scan that hits its read limit never clears a change. Review those records in Admin.
- `assign_subject_teacher` and `upsert_staff_subject_assignment` update the offering and its teacher assignment. Include multiple `upsert_staff_subject_assignment` operations for a staff assignment batch. Teachers must already have active school memberships. `assign_class_form_teacher` updates both the class and its active session.
- `propose_invoice_reduction` takes a positive whole-kobo `amountMinor` and a `reason`. Submit it on its own. Approving the change set files a version-bound fixed discount request in Finance. `applied` means the handoff succeeded, not that any money moved. A different Finance reviewer must approve posting through the existing ledger workflow. Reversals stay in Finance.

`agentControlChangeSets` provides `listChangeSets`, `getChangeSetDetail`, and `listAgentAuditEvents`. Approval, rejection, and undo each have a `preview*ChangeSet` query and a mutation that takes an idempotency key. The inbox shows whether a snapshot is available. The detail and Undo preview check for newer work and explain why Undo may be blocked. For time-sensitive checks, pass the review time in `asOf`. The mutations always use server time. Undo restores the whole batch or changes nothing. The activity feed requires branch audit access for Operations.

## Convex data flow

The HTTP endpoint checks live access and consumes quota before running a tool. `agentMcpCredentials` stores the digest of the bearer, its display prefix, issuer, scopes, expiry, and revocation metadata. Plaintext is returned only when a credential is first issued. `agentChangeSets` stores the typed operations, reviewed impact, decision, and, for reversible changes, a bounded snapshot of the fields to restore and any records to remove. Apply and undo check record state and write atomically. Both tables are school-owned and included in tenant purge and demo reset. `classSubjects.inactive` is optional, so existing offerings stay active. No deployment configuration changes are included here.
