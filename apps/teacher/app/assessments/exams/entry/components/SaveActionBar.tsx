"use client";

import { Save, Loader2 } from "lucide-react";
import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useSaveAction } from "@school/shared/examSelection/client";
import type { SaveBarProps } from "@school/shared/examSelection";

type SaveActionBarProps = SaveBarProps;

export function SaveActionBar({
  hasUnsavedChanges,
  hasValidationErrors,
  errorCount,
  onSave,
  onCancel,
  dirtyCount,
  isEditingLocked = false,
  lockMessage,
}: SaveActionBarProps) {
  const { isSaving, handleSave } = useSaveAction({
    hasUnsavedChanges,
    isEditingLocked,
    dirtyCount,
    onSave,
    messages: {
      toastId: "teacher-exam-entry-save-result",
      errorTitle: "Unable to save exam results",
    },
  });

  const isDisabled = isEditingLocked || !hasUnsavedChanges || isSaving;

  return (
    <div className="sticky bottom-0 z-30 flex flex-wrap items-center justify-end gap-2 border-t border-ui-border bg-ui-surface py-2.5">
      {isEditingLocked && lockMessage && <p className="w-full text-xs font-semibold text-status-warning-fg sm:mr-auto sm:w-auto">{lockMessage}</p>}
      <button type="button" onClick={onCancel} disabled={isSaving} className={workspaceControlClass}>Cancel</button>
      <button type="button" onClick={handleSave} disabled={isDisabled} className={workspacePrimaryClass}>
        {isSaving ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Save aria-hidden="true" className="size-4" />}
        {isSaving ? "Saving…" : isEditingLocked ? "Editing locked" : hasValidationErrors
          ? `Fix ${errorCount} ${errorCount === 1 ? "error" : "errors"}` : "Save changes"}
      </button>
    </div>
  );
}
