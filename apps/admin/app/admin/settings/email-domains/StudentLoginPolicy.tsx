"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { StatusBadge, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

type Domain = FunctionReturnType<typeof api.functions.academic.institutionalEmail.listEmailDomainsPage>["page"][number];

export function StudentLoginPolicy({ schoolId, domains }: { schoolId: Id<"schools">; domains: Domain[] }) {
  const policy = useQuery(api.functions.academic.institutionalEmail.getStudentLoginPolicy, { schoolId });
  const save = useMutation(api.functions.academic.institutionalEmail.saveStudentLoginPolicy);
  const [draft, setDraft] = useState<{ domainId: Id<"schoolEmailDomains"> | null; expectedVersion: number } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useDirtyForm({ name: "Student login suffix policy", isDirty: draft !== null || busy, discard: () => { if (busy) throw new Error("Wait for the policy save to finish."); setDraft(null); setReviewing(false); } });
  if (!policy) return <WorkspacePanel compact title="Student login suffix">
    <p role="status" className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">Loading student login suffix…</p>
  </WorkspacePanel>;
  const eligible = domains.filter(domain => domain.status === "verified" && domain.verifiedAt !== undefined && !/\.(local|invalid|test|example)$/.test(domain.domain));
  const selectedId = draft?.domainId ?? (draft ? null : policy.domainId);
  const confirm = async () => {
    if (!draft || busy || !policy.canEdit) return;
    setBusy(true); setMessage("");
    try {
      await save({ schoolId, ...draft, confirmed: true });
      setDraft(null); setReviewing(false); setMessage("Suffix saved for newly admitted students.");
    } catch (error) { setMessage(getUserFacingErrorMessage(error, "Couldn’t save the suffix. Reload and review the current settings.")); }
    finally { setBusy(false); }
  };
  return <WorkspacePanel compact title="Student login suffix">
    <div className="space-y-3 border-t border-ui-border p-3.5 text-sm">
      <dl className="space-y-1">
        <dt className="text-xs font-medium text-ui-fg-muted">Current suffix</dt>
        <dd>{policy.suffix ? <span className="break-all font-mono font-semibold">{policy.suffix}</span> : <StatusBadge label="Unavailable" tone="warning" borderStyle="dashed" />}</dd>
      </dl>
      <p className="text-ui-fg-muted">Applies to newly admitted students only. Existing login IDs don’t change, and login IDs are not inboxes.</p>
      {policy.unavailableReason && <p role="alert" className="text-status-warning-fg">{policy.unavailableReason}</p>}
      <label className="block space-y-1 text-sm font-medium text-ui-fg">
        <span>Suffix for new student logins</span>
        <select className={workspaceInputClass} disabled={!policy.canEdit || busy} value={selectedId ?? ""} onChange={event => {
          const domain = eligible.find(item => item._id === event.target.value);
          if (event.target.value === "" || domain) { setDraft({ domainId: domain?._id ?? null, expectedVersion: policy.version }); setReviewing(false); setMessage(""); }
        }}>
          <option value="">School’s default .local suffix</option>
          {selectedId && !eligible.some(domain => domain._id === selectedId) && <option value={selectedId} disabled>Configured domain unavailable</option>}
          {eligible.map(domain => <option key={domain._id} value={domain._id}>{domain.domain} · {domain.schoolId === schoolId ? "Branch-owned" : "Shared by group"}</option>)}
        </select>
      </label>
      <p className="text-ui-fg-muted">{policy.canEdit ? "Only verified domains can replace the default suffix." : "Read-only. Changing the suffix requires domain permissions."}</p>
      {draft && <button type="button" className={reviewing ? workspaceControlClass : workspacePrimaryClass} disabled={busy} onClick={() => setReviewing(true)}>Review suffix change</button>}
      {reviewing && draft && <div className="space-y-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
        <p>Apply this suffix to newly admitted students? Existing logins and notification sender settings won’t change.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy} onClick={() => void confirm()}>Confirm student suffix</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReviewing(false); setDraft(null); }}>Cancel suffix change</button>
        </div>
      </div>}
      {message && <p role="status">{message}</p>}
    </div>
  </WorkspacePanel>;
}
