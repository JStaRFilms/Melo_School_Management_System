"use client";

import { useState, type FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { BadgeCheck, Copy, KeyRound, Link2, RefreshCw } from "lucide-react";
import { getUserFacingErrorMessage } from "@school/shared";

import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { AccountNoticePanel } from "./AccountNoticePanel";
import { PortalStateLabel } from "./PortalStateLabel";
import { QueryErrorBoundary } from "./QueryErrorBoundary";
import type { EnrollmentNotice } from "./types";

interface PortalCredentialPanelProps {
  schoolId?: Id<"schools">;
  title: string;
  description?: string;
  userId: string;
  userName: string;
  email: string;
  onNotice: (notice: EnrollmentNotice) => void;
}

interface PortalCredentialResult {
  userId: string;
  email: string;
  temporaryPassword: string;
  operationId: string;
}

export function PortalCredentialPanel(props: PortalCredentialPanelProps) {
  return <QueryErrorBoundary key={props.userId} message="Could not check portal access."><PortalCredentialPanelContent {...props} /></QueryErrorBoundary>;
}

function PortalCredentialPanelContent({
  schoolId,
  title,
  description,
  userId,
  userName,
  email,
  onNotice,
}: PortalCredentialPanelProps) {
  const upsertPortalCredentials = useAction(
    api.functions.academic.studentEnrollment.upsertPortalCredentials
  );
  const createParentInvitation = useMutation(
    api.functions.academic.invitations.createParentInvitation
  );

  const account = useQuery(api.functions.academic.studentEnrollment.getPortalAccountState, { schoolId, userId: userId as Id<"users"> });
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [result, setResult] = useState<PortalCredentialResult | null>(null);
  const [inviteLink, setInviteLink] = useState<{ url: string; deliveryState: string } | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [loginIdCopied, setLoginIdCopied] = useState(false);
  const [isInviting, setIsInviting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const effectiveEmail = account?.email ?? email;
  const isSyntheticStudentLogin = effectiveEmail.toLowerCase().endsWith(".local");

  const handleSendParentInvite = async () => {
    if (isInviting) return;
    setIsInviting(true);
    try {
      const created = await createParentInvitation({
        schoolId,
        userId: userId as Id<"users">,
      });
      setInviteLink({ url: created.inviteUrl, deliveryState: created.deliveryState });
      setInviteCopied(false);
      onNotice({
        tone: "success",
        message: `Invite link ready for ${userName}.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        message: getUserFacingErrorMessage(error, "Could not create portal invitation."),
      });
    } finally {
      setIsInviting(false);
    }
  };

  const copyCredentials = async () => {
    if (!result || result.userId !== userId) {
      return;
    }

    try {
      await navigator.clipboard.writeText(
        `Login ID: ${result.email}\nTemp Password: ${result.temporaryPassword}`
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("PortalCredentialPanel:copyCredentials", error);
      onNotice({
        tone: "error",
        message: "We couldn't copy the portal credentials right now.",
      });
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const password = temporaryPassword.trim();
    if (!password) {
      onNotice({
        tone: "error",
        message: "A temporary password is required.",
      });
      return;
    }

    if (isSubmitting || !account || !["not_provisioned", "provisioned"].includes(account.state)) return;
    const targetUserId = userId;
    setResult(null);
    setIsSubmitting(true);
    try {
      const response = await upsertPortalCredentials({
        schoolId,
        userId: targetUserId as Id<"users">,
        temporaryPassword: password,
        requestKey: crypto.randomUUID(),
      });

      setTemporaryPassword("");
      setResult(response);
      setCopied(false);
      onNotice({
        tone: "success",
        message: `Portal credentials updated for ${userName}.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        message: getUserFacingErrorMessage(
          error,
          "Portal credential update failed."
        ),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (result && result.userId === userId) {
    return (
      <section className="space-y-4 pt-6 border-t border-ui-border">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BadgeCheck className="h-4 w-4 text-status-success-fg" />
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-status-success-fg">
              Portal Access Ready
            </p>
          </div>
          <h4 className="text-sm font-black text-status-success-fg">{title}</h4>
          {description && (
            <p className="text-xs font-medium leading-relaxed text-status-success-fg">
              {description}
            </p>
          )}
        </div>

        <div className="space-y-2 rounded-xl border border-status-success-border bg-ui-surface p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
              Login ID
            </span>
            <div className="flex min-w-0 items-center gap-2">
              <span className="break-all font-mono text-xs font-bold text-ui-fg">{result.email}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(result.email)
                    .then(() => {
                      setLoginIdCopied(true);
                      window.setTimeout(() => setLoginIdCopied(false), 2000);
                    })
                    .catch(() => {
                      onNotice({
                        tone: "error",
                        message: "Could not copy login ID right now.",
                      });
                    });
                }}
                aria-label="Copy login ID"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-ui-border bg-ui-surface-subtle px-2 text-[10px] font-bold text-ui-fg-muted transition hover:bg-ui-surface-subtle hover:text-ui-fg"
              >
                {loginIdCopied ? <BadgeCheck className="h-3 w-3 text-status-success-fg" /> : <Copy className="h-3 w-3" />}
                <span>{loginIdCopied ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
              Temporary Password
            </span>
            <span className="text-sm font-black text-ui-fg">{result.temporaryPassword}</span>
          </div>
          <button
            type="button"
            onClick={() => void copyCredentials()}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-status-success-bg px-4 text-xs font-black uppercase tracking-[0.12em] text-status-success-fg transition hover:bg-status-success-bg"
          >
            {copied ? <BadgeCheck className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy Login Details"}
          </button>
        </div>

        <AccountNoticePanel schoolId={schoolId} userId={userId as Id<"users">} />
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setCopied(false);
          }}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-status-success-border bg-ui-surface px-4 text-[11px] font-bold uppercase tracking-[0.14em] text-status-success-fg transition hover:bg-status-success-bg"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Set Another Temporary Password
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-4 pt-6 border-t border-ui-border">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-ui-fg-muted" />
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-ui-fg-muted">
            {title}
          </p>
        </div>
        <p className="text-xs font-medium leading-relaxed text-ui-fg-muted">
          {description}
        </p>
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle px-2.5 py-1.5">
            <div className="min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-ui-fg-muted">
                Login ID
              </span>
              <span className="block break-all font-mono text-[11px] font-bold text-ui-fg">
                {effectiveEmail}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  .writeText(effectiveEmail)
                  .then(() => {
                    setLoginIdCopied(true);
                    window.setTimeout(() => setLoginIdCopied(false), 2000);
                  })
                  .catch(() => {
                    onNotice({
                      tone: "error",
                      message: "Could not copy login ID right now.",
                    });
                  });
              }}
              aria-label="Copy login ID"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-ui-border bg-ui-surface px-2 text-[10px] font-bold text-ui-fg-muted transition hover:bg-ui-surface-subtle hover:text-ui-fg"
            >
              {loginIdCopied ? <BadgeCheck className="h-3 w-3 text-status-success-fg" /> : <Copy className="h-3 w-3" />}
              <span>{loginIdCopied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          {isSyntheticStudentLogin && (
            <p className="text-[11px] font-medium text-ui-fg-muted">
              School login ID (not an email inbox).
            </p>
          )}
        </div>
      </div>

      <p className="text-xs font-semibold text-ui-fg-muted"><PortalStateLabel state={account?.state} /></p>
      {account?.state === "provisioned" && <AccountNoticePanel schoolId={schoolId} userId={userId as Id<"users">} />}

      {!isSyntheticStudentLogin &&
        (account?.canInvite ?? account?.state === "not_provisioned") && (
        <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 space-y-2">
          <p className="text-xs font-semibold text-ui-fg">
            {account?.state === "reconciliation_required"
              ? "Link or recover via invite link"
              : "Invite by link (recommended)"}
          </p>
          <p className="text-[11px] text-ui-fg-muted">
            {account?.state === "reconciliation_required"
              ? "Manual temporary-password provisioning is locked because this email may already have a Melo login or an incomplete setup. Send an invite link so the parent can safely link their existing account or set their password."
              : "Lets the parent set their own password or link an existing Melo account from another school."}
          </p>
          {inviteLink ? (
            <div className="space-y-2">
              <p className="text-[11px] font-mono break-all rounded-lg border border-ui-border bg-ui-surface p-2 text-ui-fg">
                {inviteLink.url}
              </p>
              <p className="text-[11px] text-ui-fg-muted">
                {inviteLink.deliveryState === "not_configured"
                  ? "Email sending is not configured — copy and share this link."
                  : inviteLink.deliveryState === "accepted"
                    ? "Email accepted by provider. You can also copy this link."
                    : inviteLink.deliveryState === "suppressed"
                      ? "Email rate-limited — copy and share this link directly."
                      : inviteLink.deliveryState === "failed"
                        ? "Email failed to send — copy and share this link directly."
                        : "Email queued. You can also copy and share this link directly."}
              </p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(inviteLink.url)
                    .then(() => {
                      setInviteCopied(true);
                      window.setTimeout(() => setInviteCopied(false), 2000);
                    })
                    .catch(() => {
                      onNotice({
                        tone: "error",
                        message: "Could not copy invite link right now.",
                      });
                    });
                }}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-status-success-bg px-3 text-xs font-bold text-status-success-fg hover:bg-status-success-bg transition"
              >
                {inviteCopied ? <BadgeCheck className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {inviteCopied ? "Copied Invite Link" : "Copy Invite Link"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isInviting}
              onClick={() => void handleSendParentInvite()}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-ui-accent px-3 text-xs font-bold text-ui-accent-contrast hover:brightness-95 disabled:opacity-50 transition"
            >
              <Link2 className="h-3.5 w-3.5" />
              {isInviting ? "Creating invite…" : "Send / copy portal invite link"}
            </button>
          )}
        </div>
      )}

      {!isSyntheticStudentLogin &&
        account?.state === "reconciliation_required" &&
        account.canInvite === false && (
        <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-xs leading-relaxed text-status-warning-fg">
          {account.hasActiveSchoolLogin ? (
            <>
              This account is already linked to a login in this school, but the last credential operation did not finish cleanly. Ask the user to reset their password via <span className="font-semibold">Forgot password?</span> on the sign-in page, or review the account before retrying.
            </>
          ) : (
            <>
              Portal access requires review before provisioning or sending an invite link. Verify the email address and contact role first.
            </>
          )}
        </div>
      )}

      {account?.state === "provisioned" && account.selfManaged ? (
        <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs leading-relaxed text-ui-fg-muted">
          This login is self-managed or shared across schools. If the user forgets their password, they can reset it anytime using <span className="font-semibold text-ui-fg">Forgot password?</span> on the sign-in page.
        </div>
      ) : (
        <form className="space-y-3" onSubmit={handleSubmit}>
          <label className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-ui-fg-muted">
              Temporary Password
            </span>
            <input
              type="password"
              autoComplete="new-password"
              required
              value={temporaryPassword}
              onChange={(event) => setTemporaryPassword(event.target.value)}
              className={fieldInputClassName}
            />
          </label>

          <button
            type="submit"
            disabled={isSubmitting || !account || !["not_provisioned", "provisioned"].includes(account.state)}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-ui-border bg-[color:var(--melo-nav-selected)] hover:bg-[color:var(--melo-nav-selected)] px-4 text-xs font-bold text-ui-accent-fg transition-all disabled:cursor-not-allowed disabled:opacity-50 shadow-xs"
          >
            <KeyRound className="h-3.5 w-3.5 text-ui-accent-fg" />
            <span>{isSubmitting ? "Updating..." : account?.state === "provisioned" ? "Reset password" : "Provision access"}</span>
          </button>
        </form>
      )}
    </section>
  );
}

const fieldInputClassName =
  "h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-medium text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-2 focus:ring-ui-border placeholder:text-ui-fg-muted";
