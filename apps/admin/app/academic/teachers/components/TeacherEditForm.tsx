"use client";

import { useEffect, useState } from "react";
import { Send, KeyRound, Archive, X, Eye, EyeOff, Copy, Check, RefreshCw, Ban } from "lucide-react";
import { useAction, useMutation, useQuery } from "convex/react";
import { SignatureUpload } from "@school/ui";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { PersonNameFields, emptyPersonName, getUserFacingErrorMessage } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { appToast } from "@school/shared/toast";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { AccountNoticePanel } from "../../students/components/AccountNoticePanel";
import { TeacherBranchTransferPanel } from "./TeacherBranchTransferPanel";
import type { TeacherRecord } from "@/types";

function TeacherSignatureEditor({ schoolId, teacherId }: { schoolId: Id<"schools">; teacherId: Id<"users"> }) {
  const args = { schoolId, teacherId };
  const signatures = api.functions.academic.teacherSignatures;
  const signature = useQuery(signatures.get, args);
  const save = useAction(signatures.save);
  const remove = useMutation(signatures.remove);
  return <SignatureUpload title="Class teacher signature" signature={signature} getErrorMessage={getUserFacingErrorMessage}
    onUpload={async file => { await save({ ...args, bytes: await file.arrayBuffer(), fileName: file.name, contentType: file.type }); }}
    onRemove={async () => { await remove(args); }} />;
}

interface TeacherEditFormProps {
  teacher: TeacherRecord;
  schoolId?: Id<"schools">;
  onUpdate: (id: string, name: string, email: string, parts?: { firstName: string; middleName: string | null; lastName: string }) => Promise<void>;
  onResetPassword: (id: string, password: string) => Promise<void>;
  onArchive: (id: string) => void | Promise<void>;
  onClose: () => void;
  isSaving: boolean;
  isResetting: boolean;
  isArchiveStatusLoading?: boolean;
  variant?: "default" | "sheet";
  canEditProfile: boolean;
  canResetPassword: boolean;
  canArchive: boolean;
  canManageTransfers?: boolean;
}

export function TeacherEditForm({
  teacher,
  schoolId,
  onUpdate,
  onResetPassword,
  onArchive,
  onClose,
  isSaving,
  isResetting,
  isArchiveStatusLoading = false,
  variant = "default",
  canEditProfile,
  canResetPassword,
  canArchive,
  canManageTransfers = false,
}: TeacherEditFormProps) {
  const [person, setPerson] = useState(emptyPersonName);
  const parts = normalizeStructuredPersonName(person);
  const name = person.structured ? [parts.firstName, parts.middleName, parts.lastName].filter(Boolean).join(" ") : person.fullName.trim();
  const [email, setEmail] = useState("");
  const [resetPass, setResetPass] = useState("");
  const [showResetPass, setShowResetPass] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [freshInviteUrl, setFreshInviteUrl] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);

  const lifecycle = useQuery(
    api.functions.academic.academicSetup.getTeacherLifecycleDetails,
    { teacherId: teacher._id as Id<"users">, schoolId },
  );
  const resendInvitation = useMutation(
    api.functions.academic.invitations.resendSchoolInvitation,
  );
  const reissueInvitation = useMutation(
    api.functions.academic.invitations.reissueTeacherInvitation,
  );
  const revokeInvitation = useMutation(
    api.functions.academic.invitations.revokeSchoolInvitation,
  );

  useEffect(() => {
    setPerson({
      firstName: teacher.firstName ?? "",
      middleName: teacher.middleName ?? "",
      lastName: teacher.lastName ?? "",
      fullName: teacher.name,
      structured: Boolean(teacher.firstName && teacher.lastName),
    });
    setEmail(teacher.email);
    setResetPass("");
    setShowResetPass(false);
    setFreshInviteUrl(null);
    setCopiedLink(false);
  }, [teacher._id, teacher.email, teacher.name, teacher.firstName, teacher.middleName, teacher.lastName]);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || !trimmedEmail || (person.structured && (!parts.firstName || !parts.lastName))) return;
    await onUpdate(
      teacher._id,
      trimmedName,
      trimmedEmail,
      person.structured && parts.firstName && parts.lastName
        ? { firstName: parts.firstName, middleName: parts.middleName ?? null, lastName: parts.lastName }
        : undefined,
    );
  };

  const handleTriggerResetPassword = async () => {
    const trimmed = resetPass.trim();
    if (!trimmed || isResetting) return;
    await onResetPassword(teacher._id, trimmed);
    setResetPass("");
  };

  const handleResendInvite = async () => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      const res =
        lifecycle?.isPendingInvitation && lifecycle.latestInvitation
          ? await resendInvitation({
              invitationId: lifecycle.latestInvitation.invitationId,
              schoolId,
            })
          : await reissueInvitation({
              teacherId: teacher._id as Id<"users">,
              schoolId,
            });
      setFreshInviteUrl(res.inviteUrl);
      appToast.success("New invite link created", {
        description: "Share this link with the teacher to claim their login.",
      });
    } catch (error) {
      appToast.error("Could not create invitation", {
        description: getUserFacingErrorMessage(error, "Try again."),
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleRevokeInvite = async () => {
    if (!lifecycle?.latestInvitation || inviteBusy) return;
    setInviteBusy(true);
    try {
      await revokeInvitation({
        invitationId: lifecycle.latestInvitation.invitationId,
        schoolId,
      });
      appToast.success("Invitation revoked");
      onClose();
    } catch (error) {
      appToast.error("Could not revoke invitation", {
        description: getUserFacingErrorMessage(error, "Try again."),
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const isSheet = variant === "sheet";
  const archiveBlockers = [...new Set(teacher.archiveBlockers ?? [])].filter(Boolean);
  const hasArchiveBlockers = archiveBlockers.length > 0;
  const isPendingInvite = lifecycle?.isPendingInvitation === true;
  const isUnboundLogin = lifecycle?.isUnboundLogin === true;
  const isSharedIdentity = lifecycle?.sharedIdentity === true;
  const isAlsoParent = lifecycle?.hasActiveFamilyLinks === true;

  const FormContent = (
    <>
      {!isSheet && (
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h4 className="text-[9px] font-bold text-ui-fg uppercase tracking-[0.2em] font-display">
              Manage Teacher
            </h4>
            <p className="text-[10px] font-medium text-ui-fg-muted">
              Update profile, access, or branch assignment.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-full p-1.5 hover:bg-ui-surface-subtle transition-colors"
          >
            <X className="h-3 w-3 opacity-30" />
          </button>
        </div>
      )}

      {isAlsoParent && (
        <div className="rounded-xl border border-status-info-border bg-status-info-bg px-3 py-2 text-[11px] font-medium text-status-info-fg">
          Also linked as a parent in this school. Removing teacher access keeps their Family Portal access active.
        </div>
      )}

      {(isPendingInvite || isUnboundLogin) && (
        <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-3 space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-status-warning-fg">
            {isPendingInvite ? "Invitation pending acceptance" : "Invitation needed"}
          </p>
          <p className="text-[11px] text-status-warning-fg">
            {isPendingInvite
              ? "This teacher has not accepted their invite link yet."
              : "No active invite link exists for this email. Issue a new link so the teacher can claim their login."}
          </p>
          {freshInviteUrl && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono break-all rounded-md bg-ui-surface p-2 border border-status-warning-border text-ui-fg">
                {freshInviteUrl}
              </p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(freshInviteUrl).then(() => {
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  });
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-status-warning-bg px-2.5 text-[10px] font-bold uppercase tracking-wider text-status-warning-fg hover:bg-status-warning-bg"
              >
                {copiedLink ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedLink ? "Copied" : "Copy link"}
              </button>
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={inviteBusy}
              onClick={() => void handleResendInvite()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-status-warning-border bg-ui-surface px-2.5 text-[10px] font-bold uppercase tracking-wider text-status-warning-fg hover:bg-status-warning-bg disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" />
              {isPendingInvite ? "New invite link" : "Send new invite link"}
            </button>
            {isPendingInvite && lifecycle?.latestInvitation && (
              <button
                type="button"
                disabled={inviteBusy}
                onClick={() => void handleRevokeInvite()}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-status-error-border bg-ui-surface px-2.5 text-[10px] font-bold uppercase tracking-wider text-status-error-fg hover:bg-status-error-bg disabled:opacity-50"
              >
                <Ban className="h-3 w-3" />
                Revoke
              </button>
            )}
          </div>
        </div>
      )}

      {canEditProfile && (
        <form onSubmit={handleUpdate} className="space-y-3">
          <PersonNameFields
            value={person}
            onChange={setPerson}
            allowFullName={!teacher.firstName || !teacher.lastName}
          />

          <FormField label="Email Address">
            <input
              type="email"
              required
              disabled={isSharedIdentity}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10 disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
            />
          </FormField>

          <button
            type="submit"
            disabled={isSaving || !name || !email}
            className="mt-2 w-full flex h-10 items-center justify-center gap-2 rounded-lg bg-ui-accent text-[11px] font-bold uppercase tracking-widest text-ui-accent-contrast transition-all hover:brightness-95 disabled:opacity-50 active:scale-[0.98]"
          >
            <Send className="h-3 w-3" />
            {isSaving ? "Saving..." : "Update Teacher"}
          </button>
        </form>
      )}

      {canEditProfile && schoolId && (
        <TeacherSignatureEditor key={teacher._id} schoolId={schoolId} teacherId={teacher._id as Id<"users">} />
      )}

      {canManageTransfers && (
        <TeacherBranchTransferPanel
          teacherId={teacher._id as Id<"users">}
          schoolId={schoolId}
          onCompleted={onClose}
        />
      )}

      {(canResetPassword || canArchive) && (
        <div className="pt-4 border-t border-ui-border space-y-3">
          {canResetPassword && !isPendingInvite && !isUnboundLogin && (
            isSharedIdentity ? (
              <p className="text-[11px] leading-relaxed text-ui-fg-muted">
                This login is self-managed or shared across schools. The teacher can reset their password anytime via &ldquo;Forgot password?&rdquo; on the sign-in page.
              </p>
            ) : (
              <FormField label="Reset Password">
                <div className="flex gap-2">
                  <input
                    type={showResetPass ? "text" : "password"}
                    value={resetPass}
                    onChange={(e) => setResetPass(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !isResetting && resetPass.trim()) {
                        e.preventDefault();
                        void handleTriggerResetPassword();
                      }
                    }}
                    placeholder="Enter new temporary password"
                    className="h-9 flex-1 rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10 placeholder:text-ui-fg-muted"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPass((current) => !current)}
                    aria-label={showResetPass ? "Hide reset password" : "Show reset password"}
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-ui-border bg-ui-surface text-ui-fg-muted transition-all hover:bg-ui-surface-subtle"
                  >
                    {showResetPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTriggerResetPassword()}
                    disabled={isResetting || !resetPass.trim()}
                    title="Update temporary password"
                    aria-label="Update temporary password"
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-status-warning-bg text-status-warning-fg transition-all hover:bg-status-warning-bg disabled:opacity-50 active:scale-90"
                  >
                    <KeyRound className="h-4 w-4" />
                  </button>
                </div>
              </FormField>
            )
          )}

          {canResetPassword && !isPendingInvite && !isUnboundLogin && !isSharedIdentity && (
            <AccountNoticePanel schoolId={schoolId} userId={teacher._id as Id<"users">} />
          )}

          {canArchive && hasArchiveBlockers && (
            <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em]">Reassignment required</p>
              <p className="mt-1 text-[11px] font-medium leading-relaxed">
                This teacher still has active links. Reassign these first:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] font-semibold leading-relaxed">
                {archiveBlockers.slice(0, 3).map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
              {archiveBlockers.length > 3 && (
                <p className="mt-1 text-[10px] font-medium text-status-warning-fg">
                  +{archiveBlockers.length - 3} more link{archiveBlockers.length - 3 === 1 ? "" : "s"}
                </p>
              )}
            </div>
          )}

          {canArchive && (
            <div className="flex justify-between items-center pt-2">
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-status-error-fg uppercase tracking-[0.1em]">
                  {isAlsoParent ? "Remove Teacher Role" : "Danger Zone"}
                </span>
                <p className="text-[11px] text-ui-fg-muted font-medium">
                  {isAlsoParent
                    ? "Revokes staff access; keeps Family Portal."
                    : "Deactivates access; keeps past records."}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onArchive(teacher._id)}
                disabled={isArchiveStatusLoading || hasArchiveBlockers}
                title={
                  isArchiveStatusLoading
                    ? "Checking active class and subject assignments..."
                    : hasArchiveBlockers
                      ? "Reassign active class or subject links first."
                      : undefined
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-status-error-border bg-status-error-bg px-3 text-[10px] font-bold uppercase tracking-widest text-status-error-fg transition-colors hover:bg-status-error-bg disabled:cursor-not-allowed disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
              >
                <Archive className="h-3 w-3" />
                {isArchiveStatusLoading
                  ? "Checking..."
                  : isAlsoParent
                    ? "Remove Role"
                    : "Archive"}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );

  if (isSheet) {
    return <div className="space-y-4">{FormContent}</div>;
  }

  return (
    <div className="space-y-4">
      <AdminSurface intensity="medium" rounded="lg" className="p-4 space-y-4 border-ui-border ring-1 ring-ui-border shadow-2xl">
        {FormContent}
      </AdminSurface>
    </div>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
        {label}
      </label>
      {children}
    </div>
  );
}
