"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useCallback, useEffect, useState } from "react";
import { useAction } from "convex/react";
import { Eye, EyeOff, KeyRound, Loader2, Check } from "lucide-react";
import { appToast, getErrorMessage } from "@school/shared/toast";
import {
  PlatformSheet,
  SheetFooterButtons,
  sheetPrimaryButton,
  sheetSecondaryButton,
} from "./PlatformSheet";

export interface ResetSchoolAdminPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  school: {
    _id: string;
    name: string;
    adminName: string | null;
    adminEmail: string | null;
  } | null;
}

export function ResetSchoolAdminPasswordModal({
  isOpen,
  onClose,
  school,
}: ResetSchoolAdminPasswordModalProps) {
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetPassword = useAction(
    "functions/platform/index:resetSchoolAdminPassword" as never
  );

  const schoolId = school?._id;

  const resetForm = useCallback(() => {
    setNewPassword("");
    setShowPassword(false);
  }, []);

  useEffect(() => {
    if (isOpen) resetForm();
  }, [isOpen, resetForm, schoolId]);

  if (!isOpen || !school) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newPassword || newPassword.length < 8) {
      appToast.warning("Invalid password", {
        description: "Password must be at least 8 characters.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await resetPassword({
        schoolId: school._id as never,
        newPassword,
      } as never);

      appToast.success("Password reset successfully", {
        description: "The administrator can sign in with the new password.",
      });
      resetForm();
      onClose();
    } catch (err) {
      appToast.error("Password reset failed", {
        description: getErrorMessage(err, "Could not reset admin password."),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PlatformSheet
      labelledBy="reset-school-admin-password-title"
      describedBy="reset-school-admin-password-description"
      title="Reset School Admin Password"
      subtitle={<PlatformRedactable id={`${school._id}:password-dialog`} kind="name" value={school.name} />}
      closeLabel="Close reset password dialog"
      dismissDisabled={isSubmitting}
      onClose={() => {
        if (isSubmitting) return;
        resetForm();
        onClose();
      }}
      icon={
        <div aria-hidden="true" className="rounded-xl bg-status-warning-bg p-2.5 text-status-warning-fg border border-status-warning-border">
          <KeyRound className="h-5 w-5" />
        </div>
      }
      footer={
        <SheetFooterButtons>
          <button
            type="button"
            onClick={() => {
              if (isSubmitting) return;
              resetForm();
              onClose();
            }}
            disabled={isSubmitting}
            className={sheetSecondaryButton}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="reset-school-admin-password-form"
            disabled={isSubmitting || newPassword.length < 8}
            className={`${sheetPrimaryButton} bg-ui-accent text-ui-accent-contrast hover:brightness-95`}
          >
            {isSubmitting ? (
              <>
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                Updating Password...
              </>
            ) : (
              <>
                <Check aria-hidden="true" className="h-3.5 w-3.5" />
                Confirm Password Reset
              </>
            )}
          </button>
        </SheetFooterButtons>
      }
    >
      <form id="reset-school-admin-password-form" onSubmit={handleSubmit}>
        <div className="space-y-4">
          <div className="rounded-xl bg-ui-surface-subtle p-3.5 border border-ui-border space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">Target Admin Account</div>
            <div className="text-sm font-bold text-ui-fg">{school.adminName ? <PlatformRedactable id={`${school._id}:password-dialog-admin`} kind="name" value={school.adminName} /> : "Assigned Administrator"}</div>
            <div className="text-xs text-ui-fg-muted font-mono">{school.adminEmail ? <PlatformRedactable id={`${school._id}:password-dialog-admin`} kind="email" value={school.adminEmail} /> : "No email on file"}</div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reset-school-admin-password" className="block text-xs font-bold text-ui-fg uppercase tracking-wider">
              New Temporary Password
            </label>
            <div className="relative">
              <input
                id="reset-school-admin-password"
                type={showPassword ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                autoComplete="new-password"
                autoFocus
                aria-describedby="reset-school-admin-password-requirements"
                disabled={isSubmitting}
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-3.5 py-3 pr-12 text-base font-mono text-ui-fg placeholder:text-ui-fg-muted focus:border-ui-accent-fg focus:outline-none focus:ring-2 focus:ring-ui-accent-fg disabled:opacity-50 sm:py-2.5 sm:text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                disabled={isSubmitting}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute right-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center text-ui-fg-muted hover:text-ui-fg-muted disabled:opacity-50"
              >
                {showPassword ? <EyeOff aria-hidden="true" className="h-5 w-5" /> : <Eye aria-hidden="true" className="h-5 w-5" />}
              </button>
            </div>
            <p id="reset-school-admin-password-requirements" className="text-[11px] text-ui-fg-muted">
              Use at least 8 characters. Setting a new password will revoke any active sessions for this admin user.
            </p>
          </div>
        </div>
      </form>
    </PlatformSheet>
  );
}
