"use client";

import { AdminSurface } from "@/components/ui/AdminSurface";
import { PersonNameFields, emptyPersonName } from "@school/shared";
import { normalizeStructuredPersonName } from "@school/shared/name-format";
import { Check, Copy, Link2, Send, UserCheck } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useDirtyForm, type DraftConnection, type DraftPayload } from "@school/shared/drafts";
import type { Id } from "@school/convex/_generated/dataModel";
import { PersistentFormDraftControls } from "@/components/drafts/PersistentFormDraftControls";
import { usePersistentFormDraft } from "@/usePersistentFormDraft";
import { JoiningDayField } from "@/components/lifecycle/JoiningDayField";
import { StatusBadge, WorkspaceActionRow, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

import { AccountNoticePanel } from "../../students/components/AccountNoticePanel";

type ProvisionResult = {
  email: string;
  temporaryPassword: string;
} & ({ teacherId: string } | { userId: string; membershipId?: Id<"branchMemberships"> });

export interface InviteResult {
  invitationId: string;
  targetUserId: string;
  email: string;
  invitePath: string;
  inviteUrl: string;
  expiresAt: number;
  deliveryState: string;
}

export interface PromotableParent {
  userId: Id<"users">;
  name: string;
  email: string;
  hasActiveLogin: boolean;
}

interface DraftClosure {
  schoolId: Id<"schools">;
  draftId: Id<"formDrafts">;
  expectedRevision: number;
}

interface TeacherCreationFormProps {
  onInvite?: (
    name: string,
    email: string,
    parts?: { firstName: string; middleName?: string; lastName: string },
  ) => Promise<InviteResult>;
  onProvision: (
    name: string,
    email: string,
    password: string,
    draft?: DraftClosure,
    parts?: { firstName: string; middleName?: string; lastName: string },
    joiningDay?: string,
  ) => Promise<ProvisionResult>;
  accountKind?: "teacher" | "staff";
  renderProvisionAction?: (result: ProvisionResult) => ReactNode;
  onPromoteParent?: (parentUserId: Id<"users">) => Promise<InviteResult | null | void>;
  promotableParents?: PromotableParent[];
  isSubmitting: boolean;
  guided?: boolean;
  draftContext?: {
    schoolId: Id<"schools">;
    accountId: string;
    connection: DraftConnection;
  };
}

export function inviteDeliveryLabel(state: string | null | undefined) {
  switch (state) {
    case "accepted": return "Email accepted by provider. Delivery is not confirmed.";
    case "pending": return "Email queued";
    case "sending": return "Submitting email";
    case "not_sent": return "Email not sent";
    case "not_configured": return "Email sending is not configured";
    case "suppressed": return "Email not sent due to rate limits";
    case "failed": return "Email failed to send";
    default: return "Email status unavailable";
  }
}

export function TeacherCreationForm({
  onInvite,
  onProvision,
  accountKind = "teacher",
  renderProvisionAction,
  onPromoteParent,
  promotableParents,
  isSubmitting,
  guided = false,
  draftContext,
}: TeacherCreationFormProps) {
  const label = accountKind === "staff" ? "Other staff" : "Teacher";
  const defaultPassword = onInvite
    ? ""
    : accountKind === "staff"
      ? "Staff123!Pass"
      : "Teacher123!Pass";
  const [onboardingMode, setOnboardingMode] = useState<"invite" | "password">(
    onInvite ? "invite" : "password",
  );
  const [guidedStep, setGuidedStep] = useState<"choose" | "account" | "parent">("choose");
  const [promotedParentName, setPromotedParentName] = useState<string>();
  const [joiningDay, setJoiningDay] = useState("");
  const [person, setPerson] = useState(emptyPersonName);
  const parts = normalizeStructuredPersonName(person);
  const name = person.structured
    ? [parts.firstName, parts.middleName, parts.lastName].filter(Boolean).join(" ")
    : person.fullName.trim();
  const [email, setEmail] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState(defaultPassword);
  const [result, setResult] = useState<ProvisionResult | null>(null);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [matchingParentId, setMatchingParentId] = useState<Id<"users"> | null>(null);
  const [selectedParentId, setSelectedParentId] = useState<string>("");
  const [showPromoteParent, setShowPromoteParent] = useState(false);
  const [draftInstanceKey, setDraftInstanceKey] = useState(0);

  const draftData = useMemo<DraftPayload<"staff_onboarding">>(
    () => ({
      name,
      email,
      ...(person.structured
        ? { firstName: person.firstName, middleName: person.middleName, lastName: person.lastName }
        : {}),
    }),
    [email, name, person],
  );
  const draftIsDirty =
    isSubmitting ||
    (!result &&
      !inviteResult &&
      Boolean(name || email || joiningDay || temporaryPassword !== defaultPassword));
  const draft = usePersistentFormDraft({
    formKey: "staff_onboarding",
    schoolId: draftContext?.schoolId,
    accountId: draftContext?.accountId,
    connection: draftContext?.connection ?? {
      connected: false,
      authenticated: false,
      accountId: null,
    },
    currentData: draftData,
    isDirty: draftIsDirty,
    instanceKey: draftInstanceKey,
    onRestore: (payload) => {
      setJoiningDay("");
      setPerson({
        firstName: payload.firstName ?? "",
        middleName: payload.middleName ?? "",
        lastName: payload.lastName ?? "",
        fullName: payload.name,
        structured: Boolean(payload.firstName && payload.lastName),
      });
      setEmail(payload.email);
      setTemporaryPassword("");
      setResult(null);
      setInviteResult(null);
      setSubmitError("");
    },
  });

  const resetForm = () => {
    setJoiningDay("");
    setPerson(emptyPersonName);
    setEmail("");
    setTemporaryPassword(defaultPassword);
    setResult(null);
    setInviteResult(null);
    setSubmitError("");
    setMatchingParentId(null);
    setCopied(false);
    setSelectedParentId("");
    setPromotedParentName(undefined);
  };

  const requestDeparture = useDirtyForm({
    name: `${label} onboarding`,
    isDirty: draftIsDirty,
    save: draftContext ? draft.retrySave : undefined,
    discard: async () => {
      if (isSubmitting) throw new Error("Wait for account creation to finish before leaving.");
      if (draftContext) await draft.handleDiscardDraft();
      resetForm();
      if (draftContext) setDraftInstanceKey((key) => key + 1);
    },
  });

  const normalizedParentMatch = useMemo(() => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) return null;
    return promotableParents?.find((p) => p.email.toLowerCase() === trimmed) ?? null;
  }, [email, promotableParents]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !name || !email || (person.structured && (!parts.firstName || !parts.lastName))) {
      return;
    }

    setSubmitError("");
    setMatchingParentId(null);
    const structuredParts =
      person.structured && parts.firstName && parts.lastName
        ? { firstName: parts.firstName, middleName: parts.middleName, lastName: parts.lastName }
        : undefined;

    if (onboardingMode === "invite" && onInvite) {
      try {
        const created = await onInvite(name, email, structuredParts);
        if (draftContext) draft.submissionSucceeded();
        setInviteResult(created);
        setSubmitError("");
      } catch (err) {
        const data = (err as { data?: { code?: string; parentUserId?: Id<"users">; message?: string } })?.data;
        if (data?.code === "SAME_SCHOOL_PARENT_EXISTS" && data.parentUserId) {
          setMatchingParentId(data.parentUserId);
          setSubmitError(data.message ?? "This email already belongs to a parent in this school.");
        } else {
          setSubmitError("We could not send that teacher invitation right now.");
        }
      }
      return;
    }

    if (!temporaryPassword) return;
    let closure: DraftClosure | null = null;
    if (draftContext) {
      try {
        closure = await draft.prepareSubmission();
      } catch {
        setSubmitError("Save the draft before creating the account. Your edits are still here.");
        return;
      }
    }
    try {
      const res = await onProvision(
        name,
        email,
        temporaryPassword,
        closure ?? undefined,
        structuredParts,
        joiningDay || undefined,
      );
      if (res) {
        if (draftContext) draft.submissionSucceeded();
        setResult(res);
        setSubmitError("");
      }
    } catch {
      if (draftContext) draft.submissionFailed();
      setSubmitError(`We could not create that ${label.toLowerCase()} account right now.`);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  };

  const changeMethod = () => {
    setGuidedStep("choose");
    setSubmitError("");
  };
  const chooseAccount = (mode: "invite" | "password") => {
    setOnboardingMode(mode);
    setGuidedStep("account");
  };

  if (guided && promotedParentName) {
    return <div className="space-y-3" role="status">
      <StatusBadge label="Teacher access granted" tone="success" />
      <p className="text-sm">{promotedParentName} can use their existing login. Their Family Portal access stays active.</p>
      <button type="button" className={workspaceControlClass} onClick={() => { resetForm(); changeMethod(); }}>Add another teacher</button>
    </div>;
  }

  if (inviteResult) {
    return (
      <AdminSurface intensity="high" rounded="lg" className="p-4 space-y-4 shadow-xl border-status-success-border bg-status-success-bg">
        <div className="space-y-1">
          <p className="text-[11px] font-bold text-status-success-fg uppercase tracking-[0.16em]">
            {guided ? "Invitation created" : "Invitation Pending"}
          </p>
          <h4 className="text-sm font-bold text-ui-fg font-display break-all">
            {inviteResult.email}
          </h4>
          <p className="text-xs text-ui-fg-muted">
            {inviteDeliveryLabel(inviteResult.deliveryState)}
          </p>
          {guided && <StatusBadge label="Awaiting teacher acceptance" tone="warning" borderStyle="dashed" />}
        </div>

        <div className="rounded-lg bg-ui-surface p-3 border border-status-success-border shadow-xs space-y-2">
          <p className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-[0.14em]">
            Single-use invite link (expires in 7 days)
          </p>
          <p className="text-[11px] font-mono text-ui-fg break-all bg-ui-surface-subtle rounded-md p-2 border border-ui-border">
            {inviteResult.inviteUrl}
          </p>
          <button
            type="button"
            onClick={() => copyText(inviteResult.inviteUrl)}
            className="w-full flex h-8 items-center justify-center gap-2 rounded-md bg-status-success-bg text-[10px] font-bold uppercase tracking-widest text-status-success-fg transition-opacity hover:opacity-90 active:scale-95 cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied Link" : "Copy Invite Link"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            resetForm();
            if (guided) changeMethod();
            if (draftContext) setDraftInstanceKey((key) => key + 1);
          }}
          className="w-full h-9 rounded-lg border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg-muted hover:bg-ui-surface-subtle transition-colors cursor-pointer"
        >
          Invite Another Teacher
        </button>
      </AdminSurface>
    );
  }

  if (result) {
    return (
      <AdminSurface intensity="high" rounded="lg" className="p-4 space-y-4 shadow-xl border-status-success-border bg-status-success-bg">
        <div className="space-y-0.5">
          <p className="text-[11px] font-bold text-status-success-fg uppercase tracking-[0.2em]">
            {label} Added
          </p>
          <h4 className="text-sm font-bold text-ui-fg font-display">
            {result.email}
          </h4>
        </div>

        <div className="rounded-lg bg-ui-surface p-3 border border-status-success-border shadow-sm space-y-2">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-[0.15em]">
              Temporary Password
            </span>
            <span className="text-xs font-black text-ui-fg">{result.temporaryPassword}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              copyText(`Email: ${result.email}\nTemp Password: ${result.temporaryPassword}`)
            }
            className="w-full flex h-8 items-center justify-center gap-2 rounded-md bg-status-success-bg text-[10px] font-bold uppercase tracking-widest text-status-success-fg transition-opacity hover:opacity-90 active:scale-95 cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied" : "Copy Credentials"}
          </button>
        </div>

        <AccountNoticePanel
          schoolId={draftContext?.schoolId}
          userId={("teacherId" in result ? result.teacherId : result.userId) as Id<"users">}
        />
        {renderProvisionAction?.(result)}
        <button
          type="button"
          onClick={() => {
            void requestDeparture({ kind: "close" }).then((confirmed) => {
              if (confirmed && !draftIsDirty) {
                resetForm();
                if (guided) changeMethod();
                setDraftInstanceKey((key) => key + 1);
              }
            });
          }}
          className="w-full h-9 rounded-lg border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg-muted hover:bg-ui-surface-subtle transition-colors cursor-pointer"
        >
          Add Another {label}
        </button>
      </AdminSurface>
    );
  }

  const parentToPromote =
    (matchingParentId && promotableParents?.find((p) => p.userId === matchingParentId)) ||
    normalizedParentMatch;
  const selectedParent = promotableParents?.find(parent => parent.userId === selectedParentId);

  async function grantParentAccess(parent: PromotableParent) {
    if (!onPromoteParent || isSubmitting) return;
    setSubmitError("");
    try {
      const created = await onPromoteParent(parent.userId);
      if (created) {
        setInviteResult(created);
        setMatchingParentId(null);
      } else if (guided) {
        resetForm();
        setPromotedParentName(parent.name);
      } else if (parentToPromote) {
        resetForm();
      }
      setSelectedParentId("");
      setShowPromoteParent(false);
    } catch {
      setSubmitError("We could not grant teacher access right now.");
    }
  }

  if (guided && guidedStep === "choose") {
    return <div className="space-y-3">
      <p className="text-sm text-ui-fg-muted">Choose how this teacher will get access.</p>
      <div className="divide-y divide-ui-border rounded-xl border border-ui-border">
        {onInvite && <WorkspaceActionRow title="Send an invite link" description="Recommended. Let the teacher claim their own login." onSelect={() => chooseAccount("invite")} />}
        <WorkspaceActionRow title="Create an account with a temporary password" description="Set up a new login and share the details privately." onSelect={() => chooseAccount("password")} />
        {onPromoteParent && <WorkspaceActionRow title="Grant teacher access to a parent" description="Use their existing record and keep Family Portal access." onSelect={() => setGuidedStep("parent")} />}
      </div>
    </div>;
  }

  if (guided && guidedStep === "parent") {
    return <div className="space-y-3">
      <button type="button" className={workspaceControlClass} disabled={isSubmitting} onClick={changeMethod}>Change method</button>
      <h3 className="text-base font-extrabold">Grant teacher access to a parent</h3>
      {promotableParents === undefined ? <p role="status" className="text-sm text-ui-fg-muted">Loading parents…</p> : promotableParents.length === 0 ? (
        <p className="text-sm text-ui-fg-muted">No parents are available to add as teachers at this school.</p>
      ) : <>
        <label className="block space-y-1 text-xs font-semibold text-ui-fg-muted">Existing parent
          <select className={workspaceInputClass} value={selectedParentId} disabled={isSubmitting} onChange={event => setSelectedParentId(event.target.value)}>
            <option value="">Select a parent</option>
            {promotableParents.map(parent => <option key={parent.userId} value={parent.userId}>{parent.name} ({parent.email})</option>)}
          </select>
        </label>
        {selectedParent && <p className="text-sm text-ui-fg-muted">{selectedParent.hasActiveLogin ? "They can use their existing login." : "You’ll get an invite link for them to claim their login."} Family Portal access is kept.</p>}
        <button type="button" className={workspacePrimaryClass} disabled={!selectedParent || isSubmitting}
          onClick={() => { if (selectedParent) void grantParentAccess(selectedParent); }}>Grant teacher access</button>
      </>}
      {submitError && <p role="alert" className="text-sm text-status-error-fg">{submitError}</p>}
    </div>;
  }

  return (
    <AdminSurface intensity="medium" rounded="lg" className="p-4 space-y-4">
      {guided && <button type="button" className={workspaceControlClass} disabled={isSubmitting} onClick={changeMethod}>Change method</button>}
      <div className="border-b border-ui-border pb-3 space-y-1">
        <div className="flex items-center justify-between gap-2 min-h-6">
          <h4 className="text-[10px] font-bold text-ui-fg uppercase tracking-[0.2em] font-display">
            {guided ? (onboardingMode === "invite" ? "Send an invite link" : "Create a temporary-password account") : `Add ${label}`}
          </h4>
          {draftContext && (
            <PersistentFormDraftControls
              draft={draft}
              formTitle={`${label.toLowerCase()} onboarding`}
              isDirty={draftIsDirty}
              variant="compact"
              excludedFieldsNotice="Passwords are not saved in drafts."
              onDiscard={async () => {
                await draft.handleDiscardDraft();
                resetForm();
                setDraftInstanceKey((key) => key + 1);
              }}
            />
          )}
        </div>
        <p className="text-[11px] font-medium text-ui-fg-muted">
          {onboardingMode === "invite"
            ? "Send an invite link. Works for new teachers and existing Melo accounts."
            : `Create a new ${label.toLowerCase()} login with a temporary password.`}
        </p>
      </div>

      {onInvite && !guided && (
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-ui-surface-subtle p-1">
          <button
            type="button"
            onClick={() => { setOnboardingMode("invite"); setSubmitError(""); }}
            className={`rounded-md py-1.5 text-[11px] font-semibold transition ${
              onboardingMode === "invite"
                ? "bg-ui-surface text-ui-fg shadow-2xs"
                : "text-ui-fg-muted hover:text-ui-fg"
            }`}
          >
            Invite link
          </button>
          <button
            type="button"
            onClick={() => { setOnboardingMode("password"); setSubmitError(""); }}
            className={`rounded-md py-1.5 text-[11px] font-semibold transition ${
              onboardingMode === "password"
                ? "bg-ui-surface text-ui-fg shadow-2xs"
                : "text-ui-fg-muted hover:text-ui-fg"
            }`}
          >
            Temp password
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        {onboardingMode === "password" && (
          <JoiningDayField
            value={joiningDay}
            onChange={setJoiningDay}
            disabled={isSubmitting}
          />
        )}
        <PersonNameFields
          value={person}
          onChange={setPerson}
          allowFullName={!person.structured || Boolean(person.fullName)}
        />

        <FormField label="Email">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={accountKind === "staff" ? "staff@school.edu" : "teacher@school.edu"}
            className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-border"
          />
        </FormField>

        {parentToPromote && onPromoteParent && (
          <div className="rounded-xl border border-status-info-border bg-status-info-bg p-3 space-y-2">
            <p className="text-xs font-semibold text-status-info-fg">
              {parentToPromote.name} is already a parent at this school.
            </p>
            <p className="text-[11px] text-status-info-fg">
              Add teacher access to their existing record so they keep Family Portal access with one login.
            </p>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void grantParentAccess(parentToPromote)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-status-info-bg px-3 text-[11px] font-semibold text-status-info-fg hover:bg-status-info-bg disabled:opacity-50"
            >
              <UserCheck className="h-3.5 w-3.5" />
              Grant teacher access
            </button>
          </div>
        )}

        {onboardingMode === "password" && (
          <FormField label="Temporary Password">
            <input
              type="password"
              autoComplete="new-password"
              required
              value={temporaryPassword}
              onChange={(e) => setTemporaryPassword(e.target.value)}
              placeholder="Enter a temporary password"
              className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-border"
            />
          </FormField>
        )}

        <button
          type="submit"
          disabled={
            isSubmitting ||
            !name ||
            !email ||
            (onboardingMode === "password" && !temporaryPassword)
          }
          className="mt-2 w-full flex h-11 items-center justify-center gap-2 rounded-lg bg-ui-accent text-[11px] font-bold uppercase tracking-widest text-ui-accent-contrast transition-all hover:brightness-95 disabled:opacity-50 active:scale-[0.98] cursor-pointer"
        >
          {onboardingMode === "invite" ? (
            <Link2 className="h-3.5 w-3.5" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          {isSubmitting
            ? "Saving..."
            : onboardingMode === "invite"
              ? "Send Teacher Invite"
              : `Create ${label} Account`}
        </button>

        {submitError && (
          <p className="text-[11px] font-bold text-status-error-fg">{submitError}</p>
        )}
      </form>

      {!guided && onPromoteParent && promotableParents && promotableParents.length > 0 && !parentToPromote && (
        <div className="pt-3 border-t border-ui-border space-y-2">
          <button
            type="button"
            onClick={() => setShowPromoteParent((open) => !open)}
            className="text-[11px] font-semibold text-ui-fg-muted hover:text-ui-fg underline underline-offset-2"
          >
            {showPromoteParent
              ? "Hide existing parents"
              : "Hiring an existing parent at this school?"}
          </button>
          {showPromoteParent && (
            <div className="flex gap-2">
              <select
                value={selectedParentId}
                onChange={(e) => setSelectedParentId(e.target.value)}
                className="h-9 flex-1 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-xs font-medium text-ui-fg"
              >
                <option value="">Select parent…</option>
                {promotableParents.map((parent) => (
                  <option key={parent.userId} value={parent.userId}>
                    {parent.name} ({parent.email})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedParentId || isSubmitting}
                onClick={() => { if (selectedParent) void grantParentAccess(selectedParent); }}
                className="h-9 rounded-lg bg-ui-accent px-3 text-[11px] font-semibold text-ui-accent-contrast hover:brightness-95 disabled:opacity-50"
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}
    </AdminSurface>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
        {label}
      </span>
      {children}
    </label>
  );
}
