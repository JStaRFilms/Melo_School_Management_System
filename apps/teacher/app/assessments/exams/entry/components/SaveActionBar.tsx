"use client";

import { useId } from "react";
import { Save, Loader2 } from "lucide-react";
import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useSaveAction } from "@school/shared/examSelection/client";
import type { SaveBarProps } from "@school/shared/examSelection";

type SaveActionBarProps = SaveBarProps & {
  recoveryMessage?: string;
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
  onRestore,
}: SaveActionBarProps) {
  const recoveryId = useId();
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
    <div role="group" aria-label="Score saving" className="sticky bottom-0 z-30 flex flex-wrap items-center justify-end gap-2 border-t border-ui-border bg-ui-surface pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
      {isEditingLocked && lockMessage && <p className="w-full text-xs font-semibold text-status-warning-fg sm:mr-auto sm:w-auto">{lockMessage}</p>}
      {recoveryMessage && (
        <p id={recoveryId} role="status" className="basis-full rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm font-semibold text-status-warning-fg">
          {recoveryMessage}
        </p>
      )}
      <button type="button" onClick={onCancel} disabled={isSaving} className={workspaceControlClass}>Cancel</button>
      {recoveryMessage && (
        <button type="button" onClick={onRestore} disabled={isEditingLocked || isSaving} aria-describedby={recoveryId} className={workspaceControlClass}>
          Restore
        </button>
      )}
      <button type="button" onClick={handleSave} disabled={isDisabled} aria-describedby={recoveryMessage ? recoveryId : undefined} className={workspacePrimaryClass}>
        {isSaving ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Save aria-hidden="true" className="size-4" />}
        {isSaving ? "Saving…" : isEditingLocked ? "Editing locked" : hasValidationErrors && !recoveryMessage
          ? `Fix ${errorCount} ${errorCount === 1 ? "error" : "errors"}` : "Save changes"}
      </button>
    </div>
  );
}
