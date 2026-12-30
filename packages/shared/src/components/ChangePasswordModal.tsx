"use client";

import { useId, useState } from "react";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { Lock, Eye, EyeOff, X, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";

export interface ChangePasswordModalProps {
  isOpen: boolean;
  tone?: "default" | "first-bell";
  onClose: () => void;
  /**
   * Async handler to execute password change against Better Auth or API.
   * Should return an object with error message or void if success.
   */
  onChangePassword: (args: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => Promise<{ error?: { message?: string } | null } | void>;
}

export function ChangePasswordModal({
  isOpen,
  tone = "default",
  onClose,
  onChangePassword,
}: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fieldId = useId();
  if (!isOpen) return null;

  const firstBell = tone === "first-bell";

  const resetForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleClose = () => {
    if (isLoading) return;
    resetForm();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!currentPassword) {
      setErrorMessage("Please enter your current password.");
      return;
    }

    if (!newPassword) {
      setErrorMessage("Please enter a new password.");
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage("New password must be at least 8 characters long.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("New passwords do not match.");
      return;
    }

    if (currentPassword === newPassword) {
      setErrorMessage("New password must be different from current password.");
      return;
    }

    setIsLoading(true);
    try {
      const result = await onChangePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions,
      });

      if (result && typeof result === "object" && "error" in result && result.error) {
        setErrorMessage(result.error.message || "Failed to change password. Please check your current password.");
        setIsLoading(false);
        return;
      }

      setSuccessMessage("Password changed successfully!");
      setTimeout(() => {
        handleClose();
      }, 1500);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "An unexpected error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const inputClass = firstBell ? `${workspaceInputClass} max-sm:text-base` : "w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-transparent disabled:bg-slate-50 disabled:text-slate-400 transition";
  const labelClass = `mb-1.5 block font-bold ${firstBell ? "text-sm text-ui-fg" : "text-xs text-slate-700"}`;
  const revealClass = `absolute right-2 top-1/2 -translate-y-1/2 p-1 ${firstBell ? "grid size-9 place-items-center rounded text-ui-fg-muted hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg" : "text-slate-400 hover:text-slate-600"}`;

  const form = (
    <form onSubmit={handleSubmit} className={firstBell ? "space-y-4" : "p-6 space-y-4"}>
      {errorMessage && (
        <div role="alert" className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${firstBell ? "border-status-error-border bg-status-error-bg text-status-error-fg" : "text-rose-700 bg-rose-50 border-rose-200"}`}>
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div role="status" className={`flex items-center gap-2.5 rounded-xl border p-3 text-xs ${firstBell ? "border-status-success-border bg-status-success-bg text-status-success-fg" : "text-emerald-700 bg-emerald-50 border-emerald-200"}`}>
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="font-semibold">{successMessage}</span>
        </div>
      )}

      <div>
        <label htmlFor={`${fieldId}-current`} className={labelClass}>
          Current Password
        </label>
        <div className="relative">
          <input
            id={`${fieldId}-current`}
            type={showCurrent ? "text" : "password"}
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter current password"
            disabled={isLoading || Boolean(successMessage)}
            autoComplete="current-password"
            className={`${inputClass} pr-12`}
          />
          <button
            type="button"
            onClick={() => setShowCurrent(!showCurrent)}
            aria-label={showCurrent ? "Hide current password" : "Show current password"}
            className={revealClass}
          >
            {showCurrent ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor={`${fieldId}-new`} className={labelClass}>
          New Password
        </label>
        <div className="relative">
          <input
            id={`${fieldId}-new`}
            type={showNew ? "text" : "password"}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="At least 8 characters"
            disabled={isLoading || Boolean(successMessage)}
            autoComplete="new-password"
            className={`${inputClass} pr-12`}
          />
          <button
            type="button"
            onClick={() => setShowNew(!showNew)}
            aria-label={showNew ? "Hide new password" : "Show new password"}
            className={revealClass}
          >
            {showNew ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor={`${fieldId}-confirm`} className={labelClass}>
          Confirm New Password
        </label>
        <input
          id={`${fieldId}-confirm`}
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Confirm new password"
          disabled={isLoading || Boolean(successMessage)}
          autoComplete="new-password"
          className={inputClass}
        />
      </div>

      <div className="flex items-center gap-2 pt-1">
        <input
          type="checkbox"
          id={`${fieldId}-revoke`}
          checked={revokeOtherSessions}
          onChange={(e) => setRevokeOtherSessions(e.target.checked)}
          disabled={isLoading || Boolean(successMessage)}
          className={`size-4 shrink-0 cursor-pointer ${firstBell ? "accent-ui-accent focus-visible:outline-ui-accent-fg" : "rounded border-slate-300 text-slate-900 focus:ring-slate-900"}`}
        />
        <label htmlFor={`${fieldId}-revoke`} className={`cursor-pointer ${firstBell ? "text-sm text-ui-fg-muted" : "text-[11px] text-slate-500"}`}>
          Sign out of other devices and browser sessions
        </label>
      </div>

      {/* Footer Buttons */}
      <div className={`mt-2 flex items-center justify-end gap-2 border-t pt-3 ${firstBell ? "border-ui-border" : "border-slate-100"}`}>
        <button
          type="button"
          onClick={handleClose}
          disabled={isLoading}
          className={firstBell ? workspaceControlClass : "px-3.5 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isLoading || Boolean(successMessage)}
          className={firstBell ? workspacePrimaryClass : "flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors disabled:opacity-50 shadow-sm"}
        >
          {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {isLoading ? "Updating..." : "Update Password"}
        </button>
      </div>
    </form>
  );

  if (firstBell) {
    return <WorkspaceDialog title="Change password" onClose={handleClose} closeDisabled={isLoading} placement="right" scrollBody dismissOnBackdrop>
      {form}
    </WorkspaceDialog>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-blue-50 text-blue-600 border border-blue-100">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Change Password</h3>
              <p className="text-xs text-slate-500">Update your account security credentials</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isLoading}
            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {form}
      </div>
    </div>
  );
}
