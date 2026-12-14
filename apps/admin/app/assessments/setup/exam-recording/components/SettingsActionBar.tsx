"use client";

import { useState } from "react";
import { AlertCircle, Check, Loader2, RotateCcw } from "lucide-react";
import { appToast, getErrorMessage } from "@school/shared/toast";

interface SettingsActionBarProps {
  hasUnsavedChanges: boolean;
  hasValidationErrors?: boolean;
  validationMessage?: string | null;
  termLabel?: string;
  onSave: () => Promise<void>;
  onDiscard: () => void;
}

export function SettingsActionBar({
  hasUnsavedChanges,
  hasValidationErrors = false,
  validationMessage,
  termLabel,
  onSave,
  onDiscard,
}: SettingsActionBarProps) {
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSave = async () => {
    if (hasValidationErrors) {
      setSaveError(validationMessage ?? "Fix validation errors before saving.");
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      await onSave();
      appToast.success("Editing window saved", {
        id: "exam-editing-window-save",
      });
    } catch (error) {
      const message = getErrorMessage(error, "Unable to save changes.");
      setSaveError(message);
      appToast.error("Unable to save editing window", {
        id: "exam-editing-window-save",
        description: message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const isDisabled = !hasUnsavedChanges || isSaving || hasValidationErrors;

  return (
    <div className="border-t border-ui-border bg-ui-surface-subtle px-5 py-3.5 sm:px-6 space-y-2.5">
      {saveError && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-bg px-3.5 py-2 text-xs font-medium text-status-error-fg"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0 text-status-error-fg" />
          <span>{saveError}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSave}
            disabled={isDisabled}
            className="h-10 inline-flex items-center gap-2 rounded-xl bg-brand-primary hover:bg-brand-primary-hover px-4 text-xs font-semibold text-brand-primary-contrast shadow-sm transition active:scale-[0.99] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>{isSaving ? "Saving..." : "Save editing window"}</span>
          </button>

          {hasUnsavedChanges && (
            <button
              type="button"
              onClick={() => {
                setSaveError(null);
                onDiscard();
              }}
              disabled={isSaving}
              className="h-10 inline-flex items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface hover:bg-ui-surface-subtle px-3.5 text-xs font-semibold text-ui-fg transition disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5 text-ui-fg-muted" />
              <span>Discard</span>
            </button>
          )}
        </div>

        <p className="text-xs text-ui-fg-muted">
          {hasUnsavedChanges
            ? hasValidationErrors
              ? "Fix date errors above before saving."
              : `Unsaved changes for ${termLabel ?? "this term"}.`
            : `Applies only to ${termLabel ?? "the selected term"}.`}
        </p>
      </div>
    </div>
  );
}
