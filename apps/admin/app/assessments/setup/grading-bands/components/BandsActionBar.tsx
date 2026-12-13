"use client";

import { useState, useCallback } from "react";
import { Check, Loader2, RotateCcw } from "lucide-react";
import { appToast, getErrorMessage } from "@school/shared/toast";

interface BandsActionBarProps {
  hasUnsavedChanges: boolean;
  hasValidationErrors: boolean;
  onSave: () => Promise<void>;
  onDiscard: () => void;
}

export function BandsActionBar({
  hasUnsavedChanges,
  hasValidationErrors,
  onSave,
  onDiscard,
}: BandsActionBarProps) {
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = useCallback(async () => {
    if (!hasUnsavedChanges || hasValidationErrors) return;

    setIsSaving(true);

    try {
      await onSave();
      appToast.success("Grading policy saved successfully", {
        id: "grading-bands-save-result",
      });
    } catch (error) {
      appToast.error("Unable to save grading policy", {
        id: "grading-bands-save-result",
        description: getErrorMessage(error, "Save failed."),
      });
    } finally {
      setIsSaving(false);
    }
  }, [hasUnsavedChanges, hasValidationErrors, onSave]);

  if (!hasUnsavedChanges) return null;

  const isDisabled = hasValidationErrors || isSaving;

  return (
    <>
      {/* Mobile: Fixed bottom bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 p-4 border-t border-ui-border bg-ui-surface backdrop-blur-md flex items-center justify-between gap-3 z-40 shadow-2xl">
        <button
          type="button"
          onClick={onDiscard}
          disabled={isSaving}
          className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg transition-colors uppercase tracking-wider px-3 py-2.5 disabled:opacity-40 flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Discard
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isDisabled}
          className="flex-1 bg-ui-accent text-ui-accent-contrast h-11 rounded-xl text-xs font-bold shadow-md active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {isSaving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Check className="w-4 h-4 text-status-success-fg" />
          )}
          {isSaving ? "Saving Policy..." : "Save Changes"}
        </button>
      </div>

      {/* Desktop: Floating action bar */}
      <div className="hidden lg:flex fixed bottom-8 right-8 items-center gap-3 z-50 bg-ui-surface backdrop-blur-md p-2 pl-4 rounded-2xl border border-ui-border shadow-2xl shadow-black/10">
        <span className="text-xs font-medium text-ui-fg-muted mr-1">
          {hasValidationErrors ? (
            <span className="text-status-error-fg font-semibold">Resolve errors to save</span>
          ) : (
            <span>Unsaved changes</span>
          )}
        </span>
        <button
          type="button"
          onClick={onDiscard}
          disabled={isSaving}
          className="bg-ui-surface-subtle hover:bg-ui-surface-subtle text-ui-fg h-9 px-3.5 rounded-xl font-bold text-xs transition-colors disabled:opacity-40 flex items-center gap-1.5"
        >
          <RotateCcw className="w-3 h-3 text-ui-fg-muted" />
          Discard
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isDisabled}
          className="bg-ui-accent text-ui-accent-contrast h-9 px-5 rounded-xl font-bold text-xs hover:bg-ui-accent shadow-sm disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 transition-all active:scale-95"
        >
          {isSaving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Check className="w-3.5 h-3.5 text-status-success-fg" />
          )}
          {isSaving ? "Saving Policy..." : "Save Changes"}
        </button>
      </div>
    </>
  );
}
