"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { ScoreRecoveryBar, StatusBadge, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useSaveAction } from "@school/shared/examSelection/client";
import type { SaveBarProps } from "@school/shared/examSelection";

type AdminSaveActionBarProps = SaveBarProps & {
  findStudent: ReactNode;
  recoveryMessage?: string;
  clearedCount: number;
  onRestore: () => void;
};

export function AdminSaveActionBar({
  hasUnsavedChanges,
  hasValidationErrors,
  errorCount,
  onSave,
  onCancel,
  dirtyCount,
  isEditingLocked = false,
  findStudent,
  recoveryMessage,
  clearedCount,
  onRestore,
}: AdminSaveActionBarProps) {
  const { isSaving, handleSave } = useSaveAction({
    hasUnsavedChanges,
    isEditingLocked,
    dirtyCount,
    onSave,
    messages: {
      toastId: "admin-results-entry-save-result",
      errorTitle: "Unable to save results",
    },
  });

  const isDisabled = isEditingLocked || !hasUnsavedChanges || isSaving || Boolean(recoveryMessage);

  return (
    <ScoreRecoveryBar
      status={<div className="mb-1">{hasUnsavedChanges ? (
        <StatusBadge tone="warning" borderStyle="dashed" label={`Draft · ${dirtyCount} changed ${dirtyCount === 1 ? "row" : "rows"}`} />
      ) : <StatusBadge label={isEditingLocked ? "Editing locked" : "No unsaved changes"} />}</div>}
      message={hasValidationErrors ? `Check ${errorCount} ${errorCount === 1 ? "score" : "scores"} before saving.` : "Saving scores does not release report cards."}
      recovery={recoveryMessage ? { message: recoveryMessage, count: clearedCount, onRestore, disabled: isEditingLocked || isSaving } : undefined}
      secondaryActions={<>{findStudent}{hasUnsavedChanges && (
        <button type="button" onClick={onCancel} disabled={isSaving} className={workspaceControlClass}>Discard</button>
      )}</>}
    >
      {(descriptionId) => (
        <button type="button" onClick={handleSave} disabled={isDisabled} aria-describedby={descriptionId} className={workspacePrimaryClass}>
          {isSaving && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          {isSaving ? "Saving…" : isEditingLocked ? "Editing locked" : hasValidationErrors && !recoveryMessage ? "Check scores" : "Save scores"}
        </button>
      )}
    </ScoreRecoveryBar>
  );
}
