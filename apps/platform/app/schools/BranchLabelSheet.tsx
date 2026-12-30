"use client";

import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { workspaceInputClass } from "@school/ui";
import { PlatformSheet, SheetFooterButtons, sheetPrimaryButton, sheetSecondaryButton } from "./PlatformSheet";

export function BranchLabelSheet({ schoolId, name, slug, branchLabel = "", onClose }: {
  schoolId: Id<"schools">; name: string; slug: string; branchLabel?: string; onClose: () => void;
}) {
  const save = useMutation(api.functions.academic.groups.updateBranchLabel);
  const [value, setValue] = useState(branchLabel);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <PlatformSheet labelledBy="branch-label-title" title="Edit branch label" subtitle={<PlatformRedactable id={`${schoolId}:branch-label-dialog`} kind="name" value={`${name} (${slug})`} />}
    closeLabel="Close branch label editor" dismissDisabled={pending} onClose={onClose}
    footer={<SheetFooterButtons>
      <button type="button" className={sheetSecondaryButton} disabled={pending} onClick={onClose}>Cancel</button>
      <button type="submit" form="platform-branch-label" className={`${sheetPrimaryButton} bg-ui-accent text-ui-accent-contrast hover:brightness-95`} disabled={pending || value.trim() === branchLabel}>
        {pending ? "Saving…" : "Save label"}
      </button>
    </SheetFooterButtons>}>
    <form id="platform-branch-label" className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (pending) return;
      setPending(true);
      setError("");
      try {
        await save({ schoolId, branchLabel: value });
        appToast.success("Branch label saved");
        onClose();
      } catch (cause) {
        setError(getUserFacingErrorMessage(cause, "Couldn’t save the branch label. Try again."));
      } finally { setPending(false); }
    }}>
      <PlatformPrivateFields label="branch label field">
        <label className="grid gap-1 text-sm font-bold">Branch label (optional)
          <input className={workspaceInputClass} value={value} onChange={event => setValue(event.target.value)} maxLength={60} disabled={pending} />
        </label>
      </PlatformPrivateFields>
      <p className="text-xs text-ui-fg-muted">Leave blank to remove the label. The school name on report cards stays the same.</p>
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
    </form>
  </PlatformSheet>;
}
