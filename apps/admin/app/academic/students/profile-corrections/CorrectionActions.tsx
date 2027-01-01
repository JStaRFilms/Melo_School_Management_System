"use client";
import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { CORRECTION_FIELD_LABELS, toggleCorrectionField, hasUsableCorrectionNameScope, type ParentCorrectionField, type ChildCorrectionField } from "@school/shared/profile-corrections";
import { ProfileCorrectionChanges } from "@school/shared/components/ProfileCorrectionChanges";
import { requestLabels } from "./request-labels";

const refs = api.functions.academic.profileCorrections;

export function InvalidCorrectionRequestAction({ schoolId, request }: { schoolId: Id<"schools">; request: FunctionReturnType<typeof refs.listRequests>["page"][number] }) {
  const decide = useMutation(refs.decide);
  const [reason, setReason] = useState(""); const [pending, setPending] = useState(false); const [error, setError] = useState("");
  useDirtyForm({ name: "Profile correction decision", isDirty: Boolean(reason) || pending, discard: () => {
    if (pending) throw new Error("Wait for the profile correction decision to finish.");
    setReason("");
  } });
  return <div className="mt-3 space-y-2">
    <p className="text-sm">Current profile access changed. Only closing this permission is available. Profile values and draft details are withheld.</p>
    <label className="grid gap-1 text-sm font-bold">Reason to close invalid permission<input className={workspaceInputClass} value={reason} maxLength={500} disabled={pending} onChange={e => setReason(e.target.value)} /></label>
    <button type="button" className={workspaceControlClass} disabled={pending || !reason.trim()} onClick={async () => {
      setPending(true); setError("");
      try { await decide({ schoolId, requestId: request.requestId, expectedRevision: request.revision, decision: request.state === "requested" ? "reject" : "revoke", reason }); setReason(""); }
      catch (e) { setError(getUserFacingErrorMessage(e, "Permission could not be closed. Reload before retrying.")); }
      finally { setPending(false); }
    }}>Close invalid permission</button>
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
  </div>;
}

export function CorrectionDecision({ schoolId, request }: { schoolId: Id<"schools">; request: FunctionReturnType<typeof refs.getAdminRequest> }) {
  const decide = useMutation(refs.decide);
  const [parentFields, setParentFields] = useState<ParentCorrectionField[]>([]);
  const [childFields, setChildFields] = useState<ChildCorrectionField[]>([]);
  const [reason, setReason] = useState(""); const [pending, setPending] = useState(false); const [error, setError] = useState("");
  useDirtyForm({ name: "Profile correction decision", isDirty: Boolean(reason || parentFields.length || childFields.length) || pending, discard: () => {
    if (pending) throw new Error("Wait for the profile correction decision to finish.");
    setReason(""); setParentFields([]); setChildFields([]);
  } });
  async function decision(value: "grant" | "reject" | "revoke") {
    setPending(true); setError("");
    try {
      await decide({ schoolId, requestId: request._id, expectedRevision: request.revision, decision: value,
        ...(value === "grant" ? { allowedScope: { parentFields, childFields,
          parentMemberId: parentFields.includes("address") ? request.requestedScope.parentMemberId : undefined,
          childId: childFields.length ? request.requestedScope.childId : undefined } } : { reason }) });
      setReason(""); setParentFields([]); setChildFields([]);
    } catch (e) { setError(getUserFacingErrorMessage(e, "Permission decision failed. Reload the request before retrying.")); } finally { setPending(false); }
  }
  return <section aria-label="Restricted correction request detail" className="space-y-4 border-t border-ui-border pt-6">
    <h2 className="text-lg font-semibold">Request {request._id.slice(-6)} · {requestLabels[request.state]}</h2>
    <p className="text-sm">Current parent: {request.requesterName}. {request.childName && `Current child: ${request.childName}.`}</p>
    <p className="text-xs text-ui-fg-muted">Requester ID: {request.requesterUserId}. {request.requestedScope.childId && `Child ID: ${request.requestedScope.childId}.`}</p>
    <p className="text-sm">Parent&apos;s reason: {request.reason}</p>
    {request.state === "requested" && <fieldset disabled={pending} className="space-y-3"><legend className="mb-3 font-semibold">Grant only these requested fields</legend>
      {request.requestedScope.parentFields.map(field => <label key={field} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={parentFields.includes(field)} onChange={e => setParentFields(toggleCorrectionField(parentFields, field, e.target.checked, request.parentRequiresNamePair, request.requestedScope.parentFields))} />Parent · {CORRECTION_FIELD_LABELS[field]}</label>)}
      {request.requestedScope.childFields.map(field => <label key={field} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={childFields.includes(field)} onChange={e => setChildFields(toggleCorrectionField(childFields, field, e.target.checked, request.childRequiresNamePair, request.requestedScope.childFields))} />Child · {CORRECTION_FIELD_LABELS[field]}</label>)}
      {(request.parentRequiresNamePair || request.childRequiresNamePair) && <p className="text-sm">Incomplete names need both first and last name permission. Selecting a name field includes the requested pair. If either part was not requested, grant unrelated fields only or reject this request so the parent can request both.</p>}
      <button type="button" className={workspacePrimaryClass} disabled={(!parentFields.length && !childFields.length) || !hasUsableCorrectionNameScope(parentFields, request.parentRequiresNamePair) || !hasUsableCorrectionNameScope(childFields, request.childRequiresNamePair)} onClick={() => void decision("grant")}>Grant selected edit permission</button>
    </fieldset>}
    {request.allowedScope && <p className="text-sm">Granted parent fields: {request.allowedScope.parentFields.map(field => CORRECTION_FIELD_LABELS[field]).join(", ") || "none"}. Granted child fields: {request.allowedScope.childFields.map(field => CORRECTION_FIELD_LABELS[field]).join(", ") || "none"}.</p>}
    {request.state === "granted" && <p className="text-sm">Approved for a single update by the parent. {request.stale ? "Because the profile changed after approval, the parent must reload the latest details before submitting." : "No changes have been submitted yet."}</p>}
    {(request.state === "requested" || request.state === "granted") && <div className="space-y-2"><label className="grid gap-1 text-sm font-bold">Reason to {request.state === "requested" ? "reject" : "revoke"}<textarea className={`${workspaceInputClass} py-2`} rows={3} value={reason} maxLength={500} disabled={pending} onChange={e => setReason(e.target.value)} /></label><button type="button" className={workspaceControlClass} disabled={pending || !reason.trim()} onClick={() => void decision(request.state === "requested" ? "reject" : "revoke")}>{request.state === "requested" ? "Reject permission request" : "Revoke unused permission"}</button></div>}
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
    {request.decisionReason && <p className="text-sm">Decision reason: {request.decisionReason}</p>}
    {request.applied && <div className="space-y-3"><h3 className="font-semibold">Applied changes</h3><p className="text-sm">Applied {new Date(request.applied.appliedAt).toLocaleString()}. Permission was used. No further approval action remains.</p><ProfileCorrectionChanges changes={request.applied.changes} /></div>}
  </section>;
}
