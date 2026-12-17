"use client";
import React, { useEffect, useId, useState } from "react";
import { workspaceControlClass } from "@school/ui";
import { useDialogFocus } from "../drafts/useDialogFocus";

export interface UnsavedBranchSwitchModalProps {
  isOpen: boolean;
  formName: string;
  targetBranchName: string;
  lastSavedText?: string;
  supportsDraftSave?: boolean;
  onStay: () => void;
  onDiscardAndSwitch: () => void | Promise<void>;
  onSaveDraftAndSwitch?: () => Promise<void>;
}
export function UnsavedBranchSwitchModal({ isOpen, formName, targetBranchName, lastSavedText, supportsDraftSave = false, onStay, onDiscardAndSwitch, onSaveDraftAndSwitch }: UnsavedBranchSwitchModalProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId(); const descriptionId = useId();
  const handleStay = () => { if (!busy) onStay(); };
  const ref = useDialogFocus(isOpen, handleStay);
  useEffect(() => { if (isOpen) { setBusy(false); setError(null); } }, [isOpen]);
  if (!isOpen) return null;
  const run = async (action: () => void | Promise<void>) => {
    setBusy(true); setError(null);
    try { await action(); }
    catch { setError("Could not complete the request. Your edits are still here. Stay and retry, or discard when available."); }
    finally { setBusy(false); }
  };
  const departure = targetBranchName === "another branch" ? "switching branches" : targetBranchName === "another account" ? "changing accounts" : targetBranchName ? `leaving for ${targetBranchName}` : "leaving";
  return <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} aria-busy={busy} className="fixed inset-0 z-[70] flex items-center justify-center bg-[color:var(--melo-scrim)] p-4">
    <div className="w-full max-w-md rounded-xl border border-ui-border bg-ui-surface p-5 text-ui-fg shadow-xl">
      <h2 id={titleId} className="font-extrabold">Unsaved changes</h2>
      <p id={descriptionId} className="mt-3 text-sm text-ui-fg-muted">Unsaved changes: {formName}. {supportsDraftSave ? "Save a draft or discard your changes before" : "Discard your changes before"} {departure}.</p>
      {lastSavedText && <p className="mt-2 text-xs">{lastSavedText}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-status-error-fg">{error}</p>}
      {busy && <p role="status" className="text-sm">Please wait…</p>}
      <div className="mt-4 flex flex-col gap-2">
        <button type="button" data-dialog-initial disabled={busy} className={workspaceControlClass} onClick={handleStay}>Stay here</button>
        {supportsDraftSave && onSaveDraftAndSwitch && <button type="button" disabled={busy} className={workspaceControlClass} onClick={() => void run(onSaveDraftAndSwitch)}>Save draft and leave</button>}
        <button type="button" disabled={busy} className={`${workspaceControlClass} text-status-error-fg`} onClick={() => void run(onDiscardAndSwitch)}>Discard and leave</button>
      </div>
    </div>
  </div>;
}
