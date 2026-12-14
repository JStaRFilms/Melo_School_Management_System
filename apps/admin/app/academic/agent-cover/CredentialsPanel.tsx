"use client";

import { useState } from "react";
import { useAction, useConvex, useMutation, usePaginatedQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { Id } from "@school/convex/_generated/dataModel";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspaceQueueRow, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useTimetableReview } from "../timetable/useTimetableReview";
import type { ScheduleScope } from "../timetable/schedule";

const credentials = api.functions.agentCoverCredentials;
const pageSize = 20;
type Intent = { kind: "issue"; label: string } | { kind: "revoke"; credentialId: Id<"agentCoverCredentials"> };
const expiry = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function CredentialsPanel({ scope, enabled, onClose }: { scope: ScheduleScope; enabled: boolean; onClose: () => void }) {
  const client = useConvex();
  const issue = useAction(credentials.issueCredential);
  const revoke = useMutation(credentials.revokeCredential);
  const list = usePaginatedQuery(credentials.listCredentials, scope, { initialNumItems: pageSize });
  const [label, setLabel] = useState("");
  const [credentialOutcome, setCredentialOutcome] = useState("");
  const [secret, setSecret] = useState<{ token: string; expiresAt: number }>();
  const [copyStatus, setCopyStatus] = useState("");
  const [now, setNow] = useState(Date.now);
  const flow = useTimetableReview({
    preview: async (intent: Intent) => {
      if (intent.kind === "issue") {
        const result = await client.query(credentials.previewIssueCredential, { ...scope, label: intent.label });
        if (!result.enabled) throw new ConvexError("The pilot is off. New credentials can’t be issued.");
        return { conflicts: [], label: result.label, detail: `Expires ${result.expiresAfterHours} hours after it is issued.` };
      }
      const result = await client.query(credentials.previewRevokeCredential, { ...scope, credentialId: intent.credentialId });
      if (result.revoked) throw new ConvexError("This credential has already been revoked.");
      return { conflicts: [], label: result.label, detail: "The agent can no longer use this credential. It also blocks approval of its pending proposals." };
    },
    save: async (intent, idempotencyKey) => {
      if (intent.kind === "issue") return issue({ ...scope, idempotencyKey, label: intent.label });
      await revoke({ ...scope, idempotencyKey, credentialId: intent.credentialId });
      return null;
    },
    onSaved: (_intent, result) => {
      setNow(Date.now());
      setLabel("");
      if (result?.token) {
        setCopyStatus("");
        setSecret({ token: result.token, expiresAt: result.expiresAt });
      } else setCredentialOutcome(result ? "Credential issued, but the secret can’t be shown again. Revoke it before issuing a replacement." : "Credential revoked.");
    },
    confirmationError: "Credential change not confirmed. Try confirming again or return to the list to check its status.",
  });
  function prepare(intent: Intent) { setCredentialOutcome(""); void flow.prepare(intent); }
  async function copySecret(token: string) {
    try { await navigator.clipboard.writeText(token); setCopyStatus("Secret copied."); }
    catch { setCopyStatus("Couldn’t copy automatically. Select and copy the secret instead."); }
  }
  return <WorkspaceDialog title="Agent credentials" description="Credentials let connected agents propose Class Cover for this school. They cannot approve changes."
    placement="right" wide onClose={onClose} closeDisabled={flow.busy || Boolean(secret)}>
    <div className="space-y-4">
      {secret ? <>
        <p role="status" className="text-sm font-bold">Credential issued. Expires {expiry.format(secret.expiresAt)} in your local time.</p>
        <p className="text-sm">Copy the secret now and store it securely. After you dismiss this view, it cannot be shown again.</p>
        <label className="grid gap-1 text-sm font-semibold">Credential secret<input className={workspaceInputClass} type="text" readOnly value={secret.token} autoComplete="off" spellCheck={false} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} onClick={() => void copySecret(secret.token)}>Copy secret</button>
          <button type="button" className={workspaceControlClass} onClick={() => { setSecret(undefined); setCredentialOutcome("Credential issued. The secret is no longer visible."); }}>Dismiss secret</button>
        </div>
        {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
      </> : flow.review ? <>
        <WorkspaceDetail title={flow.review.input.kind === "issue" ? "Review new credential" : "Review revocation"}
          rows={[["Name", flow.review.impact.label], ["Effect", flow.review.impact.detail]]} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={flow.busy || !enabled && flow.review.input.kind === "issue"}
            onClick={() => void flow.confirm()}>{flow.review.input.kind === "issue" ? "Issue credential" : "Revoke credential"}</button>
          <button type="button" className={workspaceControlClass} disabled={flow.busy} onClick={flow.reset}>Back to credentials</button>
        </div>
      </> : <>
        {enabled ? <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault(); if (label.trim()) prepare({ kind: "issue", label: label.trim() });
        }}>
          <label className="grid flex-1 gap-1 text-sm font-semibold">Credential name<input className={workspaceInputClass} value={label}
            maxLength={80} required disabled={flow.busy} onChange={event => setLabel(event.target.value)} /></label>
          <button className={workspacePrimaryClass} disabled={flow.busy || !label.trim()}>Preview credential</button>
        </form> : <p className="text-sm">The pilot is off. You can revoke existing credentials but can’t issue new ones.</p>}
        <h3 className="font-bold">Issued credentials</h3>
        {list.status === "LoadingFirstPage" ? <p role="status">Loading credentials…</p> : list.results.length ? <ul>
          {list.results.map(row => {
            const status = row.revokedAt !== null ? "Revoked" : row.expiresAt <= now ? "Expired" : "Issued";
            return <WorkspaceQueueRow key={row.credentialId} title={row.label} detail={`Expires ${expiry.format(row.expiresAt)} in your local time`}
              status={<StatusBadge label={status} />} action={row.revokedAt === null && <button type="button" className={workspaceControlClass}
                disabled={flow.busy} onClick={() => prepare({ kind: "revoke", credentialId: row.credentialId })}>Review revocation</button>} />;
          })}
        </ul> : <p className="text-sm text-ui-fg-muted">No credentials have been issued.</p>}
        {(list.status === "CanLoadMore" || list.status === "LoadingMore") && <button type="button" className={workspaceControlClass}
          disabled={list.status === "LoadingMore"} onClick={() => list.loadMore(pageSize)}>Load more credentials</button>}
      </>}
      {flow.busy && <p role="status" className="text-sm">{flow.review ? "Confirming credential change…" : "Checking credential…"}</p>}
      {credentialOutcome && <p role="status" className="text-sm">{credentialOutcome}</p>}
      {flow.issue && <p role="alert" className="text-sm">{flow.issue}</p>}
    </div>
  </WorkspaceDialog>;
}
