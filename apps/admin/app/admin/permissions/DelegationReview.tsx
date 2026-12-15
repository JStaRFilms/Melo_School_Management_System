"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { canonicalPermissionKeys, getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { WorkspaceDialog, workspacePrimaryClass } from "@school/ui";
import type { Id } from "@school/convex/_generated/dataModel";
import { CapabilityChecklist } from "../components/CapabilityChecklist";
import { AccessChangeDetails, AccessChangeSummary, PermissionReviewFields } from "./PermissionReview";
import { permissionDiff, rbac, type Configuration, type Member } from "./permission-workspace";

export function DelegationReview({ schoolId, member, initial, catalog, onClose }: {
  schoolId: Id<"schools">;
  member: Member;
  initial: Configuration;
  catalog: string[];
  onClose: () => void;
}) {
  const [baseline] = useState(initial);
  const [allowed, setAllowed] = useState(() => canonicalPermissionKeys(initial.ceiling).filter(key => key !== "staff.permissions.manage"));
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const save = useMutation(rbac.setDelegationCeiling);
  const diff = permissionDiff(baseline.ceiling, allowed);
  const changed = Boolean(diff.added.length || diff.removed.length);
  const stale = conflict || baseline.revision !== initial.revision;
  const inactive = stale || pending || saved;
  useDirtyForm({ name: `Permissions ${member.name} can assign`, isDirty: !saved && (changed || !!reason || pending), discard: () => {
    if (pending) throw new Error("Wait for the access save to finish.");
    onClose();
  } });

  return <WorkspaceDialog title="Can assign to others" description={member.name} placement="right" scrollBody wide onClose={onClose} closeDisabled={pending}>
    {saved ? <p role="status" className="text-sm">Delegation limit saved.</p> : <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      if (inactive || !changed || !confirmed || reason.trim().length < 8) return;
      setPending(true); setError("");
      try {
        await save({ schoolId, targetMembershipId: member.membershipId, expectedRevision: baseline.revision, allowedCapabilities: allowed, reason: reason.trim() });
        setSaved(true);
      } catch (error) {
        if (getUserFacingErrorMessage(error, "").startsWith("CONFLICT:")) setConflict(true);
        else setError("Couldn’t confirm the save. Close this review and check the current limit before trying again.");
      } finally { setPending(false); setConfirmed(false); }
    }}>
      <p className="text-sm text-ui-fg-muted">Choose the permissions {member.name} can assign to other staff. This doesn’t change their own access or let them appoint another permissions manager.</p>
      {stale && <p role="alert" className="text-sm text-status-warning-fg">Access changed while you were editing. Close this review and open it again.</p>}
      <CapabilityChecklist catalog={canonicalPermissionKeys(catalog).filter(key => key !== "staff.permissions.manage")} selected={allowed} disabled={inactive} legend="Permissions they can assign"
        onChange={values => { setAllowed(values); setConfirmed(false); setError(""); }} />
      <div className="space-y-2 rounded-xl border border-ui-border p-3">
        <h3 className="font-extrabold">Review delegation limit</h3>
        <AccessChangeSummary diff={diff} />
        <AccessChangeDetails diff={diff} />
        <PermissionReviewFields reason={reason} onReason={value => { setReason(value); setConfirmed(false); }} confirmed={confirmed} onConfirm={setConfirmed}
          confirmLabel={`I reviewed what ${member.name} can assign to others.`} disabled={inactive} />
        {error && !stale && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
        <button type="submit" className={workspacePrimaryClass} disabled={inactive || !changed || !confirmed || reason.trim().length < 8}>{pending ? "Saving…" : "Save delegation limit"}</button>
      </div>
    </form>}
  </WorkspaceDialog>;
}
