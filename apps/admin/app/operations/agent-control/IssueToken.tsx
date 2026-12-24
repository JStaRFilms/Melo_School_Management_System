import { useId, useRef, useState } from "react";
import { useAction, useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { actionError, credentials, modeLabels, Notice, scopeLabels, type Overview, type Scope, type Token } from "./shared";

const scopeHelp = {
  read: "Read school context your permissions allow.",
  academics: "Work with classes, subjects and assignments.",
  people: "Work with staff, students and households, and propose enrollments. Does not grant role management.",
  finance: "Read allowed finance records and propose fee plan drafts or bill reductions.",
  operations: "Reserved. No tools use this scope yet.",
} satisfies Record<Token["scopes"][number], string>;
const scopeOptions = ["read", "academics", "people", "finance", "operations"] as const;
const optionClass = "flex min-h-11 items-start gap-2 rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-sm";

export function IssueToken({ scope, overview, onClose, onIssued }: {
  scope: Scope; overview: Overview; onClose: () => void;
  onIssued: (result: FunctionReturnType<typeof credentials.issueMcpCredential>) => void;
}) {
  const client = useConvex();
  const issue = useAction(credentials.issueMcpCredential);
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<Token["scopes"]>([]);
  const [ttlHours, setTtlHours] = useState(24);
  const [mode, setMode] = useState<Token["executionMode"]>("approval_required");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ intent: string; key: string }>();
  const formId = useId();
  const autoApply = mode === "auto_apply_reversible";
  const ready = overview.canIssueCredentials && Boolean(label.trim()) && scopes.length > 0 && (!autoApply || (overview.isProprietor && consent));

  async function submit() {
    if (!ready || busy) return;
    setError("");
    setBusy(true);
    try {
      const args = { ...scope, label: label.trim(), scopes: [...scopes].sort(), ttlHours, executionMode: mode };
      const preview = await client.query(credentials.previewIssueMcpCredential, args);
      const intent = JSON.stringify(preview);
      // A retry after a lost response must not issue another token for the same request.
      if (request.current?.intent !== intent) request.current = { intent, key: crypto.randomUUID() };
      onIssued(await issue({ ...scope, ...preview, idempotencyKey: request.current.key }));
    } catch (error) {
      setError(actionError(error, "Melo couldn’t confirm issuance. Try again with the same details or check the token list."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog placement="right" wide scrollBody title="Issue an agent token" onClose={onClose} closeDisabled={busy}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label className="grid gap-1 text-sm font-bold">Token label
        <input className={workspaceInputClass} value={label} maxLength={80} required disabled={busy}
          placeholder="e.g. Academic setup" onChange={event => setLabel(event.target.value)} />
      </label>
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-bold">Access scopes</legend>
        <p className="text-sm text-ui-fg-muted">Choose only what the agent needs. These choices never grant more access than you have.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {scopeOptions.map(value => <label key={value} className={optionClass}>
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-ui-accent-fg" checked={scopes.includes(value)}
              onChange={event => {
                const checked = event.target.checked;
                setScopes(current => checked ? [...current, value] : current.filter(item => item !== value));
              }} />
            <span><strong>{scopeLabels[value]}</strong><small className="block text-ui-fg-muted">{scopeHelp[value]}</small></span>
          </label>)}
        </div>
      </fieldset>
      <label className="grid gap-1 text-sm font-bold">Expires after
        <select className={workspaceInputClass} value={ttlHours} disabled={busy} onChange={event => setTtlHours(Number(event.target.value))}>
          <option value={24}>24 hours</option><option value={168}>7 days</option><option value={720}>30 days</option><option value={2160}>90 days</option>
        </select>
      </label>
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-bold">How changes are applied</legend>
        <label className={optionClass}>
          <input type="radio" name={formId} className="mt-0.5 size-4 shrink-0 accent-ui-accent-fg" checked={!autoApply}
            onChange={() => { setMode("approval_required"); setConsent(false); }} />
          <span><strong>{modeLabels.approval_required}</strong><small className="block text-ui-fg-muted">Proposed changes wait for a reviewer.</small></span>
        </label>
        <label className={optionClass}>
          <input type="radio" name={formId} className="mt-0.5 size-4 shrink-0 accent-ui-accent-fg" checked={autoApply}
            disabled={!overview.isProprietor} onChange={() => setMode("auto_apply_reversible")} />
          <span><strong>{modeLabels.auto_apply_reversible}</strong>{" "}<StatusBadge label="Proprietor only" />
            <small className="block text-ui-fg-muted">{overview.isProprietor
              ? "Eligible academic and staff changes apply after a preview, with a record for undo."
              : "Only the school proprietor can choose this option."}</small>
          </span>
        </label>
      </fieldset>
      <Notice><strong>Always requires human approval:</strong> student enrollment, fee plan drafts, bill reductions and moving scores.</Notice>
      {autoApply && <Notice warning><label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-ui-accent-fg" checked={consent} disabled={busy || !overview.isProprietor} onChange={event => setConsent(event.target.checked)} />
        I want eligible reversible changes to apply without waiting for my approval.
      </label></Notice>}
      {!overview.enabled && <Notice>Agent connections are off. You can’t issue new tokens.</Notice>}
      {error && <Notice warning alert>{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>Cancel</button>
        <button className={workspacePrimaryClass} disabled={!ready || busy}>{busy ? "Issuing…" : "Issue token"}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
