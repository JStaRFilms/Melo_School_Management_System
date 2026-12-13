"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { StatusBadge, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useSaveAction } from "@school/shared/examSelection/client";
import type { SaveBarProps } from "@school/shared/examSelection";

type AdminSaveActionBarProps = SaveBarProps & { findStudent: ReactNode };

export function AdminSaveActionBar({
  hasUnsavedChanges,
  hasValidationErrors,
  errorCount,
  onSave,
  onCancel,
  dirtyCount,
  isEditingLocked = false,
  findStudent,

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

  const isDisabled = isEditingLocked || !hasUnsavedChanges || isSaving;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        {hasUnsavedChanges ? (
          <StatusBadge tone="warning" borderStyle="dashed" label={`Draft · ${dirtyCount} changed ${dirtyCount === 1 ? "row" : "rows"}`} />
        ) : <StatusBadge label={isEditingLocked ? "Editing locked" : "No unsaved changes"} />}
        <p className="mt-1 text-xs text-ui-fg-muted">
          {hasValidationErrors ? `Check ${errorCount} ${errorCount === 1 ? "score" : "scores"} before saving.` : "Saving does not release report cards."}
        </p>
      </div>
      <div className="flex flex-1 items-center justify-end gap-2 sm:flex-none">
        {findStudent}
        {hasUnsavedChanges && (
          <button type="button" onClick={onCancel} disabled={isSaving} className={workspaceControlClass}>Discard</button>
        )}
        <button type="button" onClick={handleSave} disabled={isDisabled} className={workspacePrimaryClass}>
          {isSaving && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          {isSaving ? "Saving…" : isEditingLocked ? "Editing locked" : hasValidationErrors ? "Check scores" : "Save scores"}
        </button>
      </div>
    </div>
  );
}
