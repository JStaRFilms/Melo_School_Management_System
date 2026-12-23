# Agent Control MCP

This first slice of [#151](https://github.com/JStaRFilms/Melo_School_Management_System/issues/151) gives external agents read-only access to school context. It does not expose changes, approvals, undo or an Admin screen. The separate [Class Cover pilot](V2AgentClassCover.md) is unchanged.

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
- Credentials last 1 to 2160 hours. New credentials default to `approval_required`. Only a canonical proprietor may select `auto_apply_reversible`, and it enables no writes in this release. Loss of proprietor status disables those credentials.
- A branch is a Melo school workspace. Tokens never span a group or pick a school from tool arguments. Convex checks the issuing identity, person, managed membership and live capabilities on every authenticated request. Scope grants alone never authorize a tool. `operations` is reserved for later tools. Gate-only accounts cannot issue a usable credential.
- The student summary omits all fee fields unless the credential has `finance` scope, the issuer can view finance reports and the billing module is enabled. No tool returns guardian contact details, sponsor records, raw scores or credential data. Pending approvals omit amounts, invoice IDs and free-text reasons.
- Issuance is limited to five per hour and requests to 30 per minute, per person and school across tokens. Audits identify the school and credential but use fixed summaries; they do not contain raw arguments, results or bearer tokens. Requests with unknown tokens cannot be attributed to a school's audit log.

## Read limits

Continue paginated reads until `nextCursor` is null, including after an empty filtered page. Some nested results have their own completeness flag. A null count means that the tool could not produce a reliable count within its read limit. Billing summaries are page totals; add them by currency across the term's pages. Fee plans are shown through their applications to the selected term, or across the selected session when it has no active or specified term. For NGN, `amountMinor` fields are integer kobo.

`check_subject_score_impact` counts affected students once, then breaks them down by class and term. A recorded zero is a score. A positive hit calls for a human decision; the listed options make no change. When `complete` is false, any counts are lower bounds. `review_incomplete` means the tool hit a read limit without finding evidence. Narrow the period or class and retry; never treat an incomplete or filtered check as clearance to deactivate a subject school-wide.

## Convex data flow

`schema/v2AgentControl.ts` adds `agentMcpCredentials`, an indexed school-owned table included in tenant purge and demo reset. It stores a SHA-256 digest of the random bearer, a short display prefix, issuing identity and membership, scopes, expiry, usage and revocation metadata. Plaintext is returned only by the issue action when a row is first created. On a request, the HTTP action hashes the bearer and hands the digest to Convex. A transaction checks live access and consumes quota, runs the bounded read, and records the outcome in `auditEvents`. No student, academic or ledger rows are written. No deployment configuration changes are included here.
