import { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { KeyRound } from "lucide-react";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { IssueToken } from "./IssueToken";
import { TokenSetup, type IssuedToken } from "./TokenSetup";
import { actionError, credentials, LoadMore, modeLabels, Notice, pageSize, ReasonField, scopeLabels, Time, type Overview, type Scope, type Token } from "./shared";

type Dialog = { kind: "issue" } | { kind: "revoke"; row: Token } | { kind: "setup"; issued: IssuedToken };

export function AgentTokens({ scope, overview }: { scope: Scope; overview: Overview }) {
  const { results, status, loadMore } = usePaginatedQuery(credentials.listMcpCredentials, scope, { initialNumItems: pageSize });
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState("");
  const close = () => setDialog(undefined);
  function record(message: string) { close(); setNotice(message); }

  return <section aria-labelledby="agent-tokens-heading" className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 id="agent-tokens-heading" className="text-base font-extrabold">Agent tokens</h2>
        <p className="text-sm text-ui-fg-muted">Each token connects one agent with the access you choose.</p>
      </div>
      <button type="button" className={workspacePrimaryClass} disabled={!overview.canIssueCredentials} aria-haspopup="dialog"
        onClick={() => { setNotice(""); setDialog({ kind: "issue" }); }}>Issue token</button>
    </header>
    {!overview.enabled ? <Notice><strong>Agent connections are off</strong>
      <p>Agents can’t connect and you can’t issue new tokens. You can still revoke existing tokens.</p>
    </Notice> : !overview.canIssueCredentials && <Notice>Your current permissions don’t allow you to issue an agent token.</Notice>}
    {notice && <p role="status" className="text-sm font-semibold">{notice}</p>}
    {status === "LoadingFirstPage" ? <p role="status">Loading tokens…</p> : results.length > 0
      ? <ul className="grid gap-3 md:grid-cols-2">{results.map(row => <TokenCard key={row.credentialId} row={row} onRevoke={() => {
        setNotice(""); setDialog({ kind: "revoke", row });
      }} />)}</ul>
      : <p className="text-sm text-ui-fg-muted">{status === "Exhausted" ? "No agent tokens to show." : "No agent tokens on this page."}</p>}
    <LoadMore status={status} loadMore={loadMore} label="Load more tokens" />
    {results.length > 0 && <p className="text-xs text-ui-fg-muted">Only the start of each token is shown here. You can’t reopen a full token.</p>}
    {dialog?.kind === "issue" && <IssueToken scope={scope} overview={overview} onClose={close} onIssued={issued => {
      if (issued.token !== null) setDialog({ kind: "setup", issued: { ...issued, token: issued.token } });
      else record("The token was issued, but can’t be shown again. If you didn’t store it, revoke it and issue a new one.");
    }} />}
    {dialog?.kind === "setup" && <TokenSetup issued={dialog.issued} onClose={() => record("Token setup closed. The full token won’t be shown again.")} />}
    {dialog?.kind === "revoke" && <RevokeToken scope={scope} row={dialog.row} onClose={close} onRevoked={() => record("Token revoked.")} />}
  </section>;
}

function TokenCard({ row, onRevoke }: { row: Token; onRevoke: () => void }) {
  const expired = row.expiresAt <= Date.now();
  return <li className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-4">
    <div className="flex flex-wrap items-start gap-2">
      <KeyRound size={17} className="mt-0.5 shrink-0 text-ui-accent-fg" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h3 className="break-words font-extrabold">{row.label}</h3>
        <code className="text-xs text-ui-fg-muted">{row.tokenPrefix}…</code>
      </div>
      {row.revokedAt !== null ? <StatusBadge label="Revoked" borderStyle="dotted" />
        : expired ? <StatusBadge label="Expired" tone="warning" borderStyle="dashed" />
        : <StatusBadge label="Active" tone="success" />}
    </div>
    <dl className="space-y-2 border-y border-ui-border py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1"><dt className="text-ui-fg-muted">Mode</dt>
        <dd><StatusBadge label={modeLabels[row.executionMode]} tone={row.executionMode === "auto_apply_reversible" ? "info" : "neutral"}
          borderStyle={row.executionMode === "approval_required" ? "dashed" : "solid"} /></dd></div>
      <div className="flex flex-wrap justify-between gap-x-2"><dt className="text-ui-fg-muted">Last used</dt><dd>{row.lastUsedAt === null ? "Never" : <Time value={row.lastUsedAt} />}</dd></div>
      <div className="flex flex-wrap justify-between gap-x-2"><dt className="text-ui-fg-muted">Expires</dt><dd><Time value={row.expiresAt} /></dd></div>
    </dl>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ul aria-label="Access scopes" className="flex flex-wrap gap-1">{row.scopes.map(item => <li key={item}><StatusBadge label={scopeLabels[item]} /></li>)}</ul>
      {row.revokedAt === null && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={onRevoke}>Revoke</button>}
    </div>
  </li>;
}

function RevokeToken({ scope, row, onClose, onRevoked }: { scope: Scope; row: Token; onClose: () => void; onRevoked: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const target = { ...scope, credentialId: row.credentialId };
  const preview = useQuery(credentials.previewRevokeMcpCredential, target);
  const revoke = useMutation(credentials.revokeMcpCredential);

  async function confirm() {
    if (!preview || preview.revoked || busy) return;
    setError("");
    setBusy(true);
    try {
      await revoke({ ...target, reason: reason.trim() || undefined, idempotencyKey: crypto.randomUUID() });
      onRevoked();
    } catch (error) {
      setError(actionError(error, "Melo couldn’t confirm the revocation. Check the token before trying again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog placement="right" title="Revoke token?" onClose={onClose} closeDisabled={busy}>
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="break-words font-extrabold">{preview?.label ?? row.label}</h3>
        <p className="text-sm text-ui-fg-muted"><code>{row.tokenPrefix}…</code> · {modeLabels[row.executionMode]}</p>
      </div>
      <Notice warning><p>This token stops working as soon as it’s revoked. The activity already recorded is kept.</p></Notice>
      {!preview ? <p role="status">Checking token status…</p> : preview.revoked && <Notice>This token has already been revoked.</Notice>}
      <ReasonField value={reason} onChange={setReason} disabled={busy || preview?.revoked === true} />
      {error && <Notice warning alert>{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className={workspacePrimaryClass} disabled={!preview || preview.revoked || busy} onClick={() => void confirm()}>{busy ? "Revoking…" : "Revoke token"}</button>
      </div>
    </div>
  </WorkspaceDialog>;
}
