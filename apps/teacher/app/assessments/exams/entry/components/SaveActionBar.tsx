"use client";

import { Save, Loader2 } from "lucide-react";
import { ScoreRecoveryBar, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useSaveAction } from "@school/shared/examSelection/client";
import type { SaveBarProps } from "@school/shared/examSelection";

type SaveActionBarProps = SaveBarProps & {
  recoveryMessage?: string;
  clearedCount: number;
  onRestore: () => void;
};

export function SaveActionBar({
  hasUnsavedChanges,
  hasValidationErrors,
  errorCount,
  onSave,
  onCancel,
  dirtyCount,
  isEditingLocked = false,
  lockMessage,
  recoveryMessage,
  clearedCount,
  onRestore,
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

  const isDisabled = isEditingLocked || !hasUnsavedChanges || isSaving || Boolean(recoveryMessage);

  return (
    <ScoreRecoveryBar
      status={isEditingLocked && lockMessage && <p className="mb-1 text-xs font-semibold text-status-warning-fg">{lockMessage}</p>}
      message="Saving scores does not release report cards."
      recovery={recoveryMessage ? { message: recoveryMessage, count: clearedCount, onRestore, disabled: isEditingLocked || isSaving } : undefined}
      secondaryActions={<button type="button" onClick={onCancel} disabled={isSaving} className={workspaceControlClass}>Cancel</button>}
    >
      {(descriptionId) => (
        <button type="button" onClick={handleSave} disabled={isDisabled} aria-describedby={descriptionId} className={workspacePrimaryClass}>
          {isSaving ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Save aria-hidden="true" className="size-4" />}
          {isSaving ? "Saving…" : isEditingLocked ? "Editing locked" : hasValidationErrors && !recoveryMessage
            ? `Fix ${errorCount} ${errorCount === 1 ? "error" : "errors"}` : "Save scores"}
        </button>
      )}
    </ScoreRecoveryBar>
  );
}
