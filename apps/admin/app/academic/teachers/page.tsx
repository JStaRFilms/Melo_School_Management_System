"use client";

import { useMemo, useState, useEffect } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { X } from "lucide-react";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { MetricCard, PageHeader, WorkspacePanel, workspaceContentClass } from "@school/ui";
import { AdminSheet } from "@/components/ui/AdminSheet";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { lifecycleButton } from "@/components/lifecycle/LifecycleContextFields";
import { StaffLifecyclePanel } from "../../admin/components/StaffLifecyclePanel";
import { StaffServiceDirectory } from "../../admin/components/StaffServiceDirectory";
import { TeacherCreationForm, type InviteResult } from "./components/TeacherCreationForm";
import { TeacherEditForm } from "./components/TeacherEditForm";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { TeacherRecord } from "@/types";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useDraftConnection } from "@/useDraftConnection";

type ProvisionResult = {
  teacherId: string;
  email: string;
  temporaryPassword: string;
};
type DraftClosure = {
  schoolId: Id<"schools">;
  draftId: Id<"formDrafts">;
  expectedRevision: number;
};

function normalizeArchiveBlockers(blockers: string[] | undefined) {
  return [...new Set(blockers ?? [])].filter(Boolean);
}

function summarizeArchiveBlockers(blockers: string[]) {
  const normalizedBlockers = normalizeArchiveBlockers(blockers);

  if (normalizedBlockers.length <= 3) {
    return normalizedBlockers.join(", ");
  }

  return `${normalizedBlockers.slice(0, 3).join(", ")}, and ${
    normalizedBlockers.length - 3
  } more`;
}

function getTeacherArchiveBlockerMessage(blockers: string[]) {
  return `Reassign this teacher before archiving. Active links: ${summarizeArchiveBlockers(
    blockers
  )}.`;
}

export default function TeachersPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  return schoolId ? <TeachersWorkspace key={schoolId} schoolId={schoolId} /> : null;
}

function TeachersWorkspace({ schoolId }: { schoolId: Id<"schools"> }) {
  const { workspaceAccess, session } = useAuth();
  const draftConnection = useDraftConnection();
  const canOnboard = hasEffectiveCapability(workspaceAccess, "staff.onboard");
  const canEditProfile = hasEffectiveCapability(workspaceAccess, "staff.profiles.edit");
  const canResetPassword = hasEffectiveCapability(workspaceAccess, "staff.password.reset");
  const canArchive = hasEffectiveCapability(workspaceAccess, "staff.account.suspend");
  const canManageTransfers =
    canOnboard || hasEffectiveCapability(workspaceAccess, "staff.assignments.manage");

  const draftContext = schoolId && session?.user.id
    ? { schoolId, accountId: session.user.id, connection: draftConnection }
    : undefined;
  const teachers = useQuery(
    api.functions.academic.academicSetup.listTeachers,
    { schoolId },
  ) as TeacherRecord[] | undefined;
  const promotableParents = useQuery(
    api.functions.academic.academicSetup.listPromotableParents,
    canOnboard && schoolId ? { schoolId } : "skip",
  );
  const pendingTransfers = useQuery(
    api.functions.academic.staffTransfers.listTeacherBranchTransfers,
    schoolId ? { schoolId } : "skip",
  );

  const createTeacherInvitation = useMutation(api.functions.academic.invitations.createTeacherInvitation);
  const promoteParentToTeacher = useMutation(api.functions.academic.academicSetup.promoteParentToTeacher);
  const acceptBranchTransfer = useMutation(api.functions.academic.staffTransfers.acceptTeacherBranchTransfer);
  const cancelBranchTransfer = useMutation(api.functions.academic.staffTransfers.cancelTeacherBranchTransfer);
  const createTeacher = useAction(api.functions.academic.academicSetup.createTeacher);
  const updateTeacherProfile = useAction(api.functions.academic.academicSetup.updateTeacherProfile);
  const resetTeacherPassword = useAction("functions/academic/academicSetup:resetTeacherPassword" as never);
  const archiveTeacher = useMutation("functions/academic/academicSetup:archiveTeacher" as never);

  const [selectedTeacherId, setSelectedTeacherId] = useState<string | null>(null);
  const [teacherToArchive, setTeacherToArchive] = useState<TeacherRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [transferTitles, setTransferTitles] = useState<Record<string, string>>({});
  const isMobile = useIsMobile();

  const showNotice = (notice: { tone: "success" | "error"; title?: string; message: string }) => {
    const title = notice.title ?? (notice.tone === "success" ? "Success" : "Something went wrong");

    if (notice.tone === "success") {
      appToast.success(title, { description: notice.message });
      return;
    }

    appToast.error(title, { description: notice.message });
  };

  const selectedTeacher = useMemo(() => 
    teachers?.find((t) => t._id === selectedTeacherId) ?? null,
  [teachers, selectedTeacherId]);
  const selectedTeacherArchiveBlockers = useQuery(
    "functions/academic/academicSetup:getTeacherArchiveBlockers" as never,
    selectedTeacherId && canArchive
      ? ({ teacherId: selectedTeacherId, schoolId } as never)
      : ("skip" as never)
  ) as string[] | undefined;
  const isArchiveStatusLoading =
    Boolean(selectedTeacherId && canArchive) && selectedTeacherArchiveBlockers === undefined;
  const selectedTeacherWithArchiveState = useMemo(
    () =>
      selectedTeacher
        ? {
            ...selectedTeacher,
            archiveBlockers: normalizeArchiveBlockers(
              selectedTeacherArchiveBlockers
            ),
          }
        : null,
    [selectedTeacher, selectedTeacherArchiveBlockers]
  );

  useEffect(() => {
    if (selectedTeacherId && isMobile) {
      const el = document.getElementById("teacher-builder-section");
      el?.scrollIntoView({ behavior: "smooth" });
    }
  }, [selectedTeacherId, isMobile]);

  const handleInvite = async (
    name: string,
    email: string,
    parts?: { firstName: string; middleName?: string; lastName: string },
  ): Promise<InviteResult> => {
    setIsSubmitting(true);
    try {
      const response = await createTeacherInvitation({
        schoolId,
        name: name.trim(),
        ...parts,
        email: email.trim().toLowerCase(),
      });
      showNotice({
        tone: "success",
        title: "Invitation Created",
        message: `Invite link ready for ${response.email}.`,
      });
      return response;
    } catch (err) {
      const message = getUserFacingErrorMessage(err, "Failed to create invitation.");
      showNotice({ tone: "error", title: "Invite Failed", message });
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePromoteParent = async (
    parentUserId: Id<"users">,
  ): Promise<InviteResult | null> => {
    setIsSubmitting(true);
    try {
      const res = await promoteParentToTeacher({
        parentUserId,
        schoolId,
      });
      showNotice({
        tone: "success",
        title: "Teacher Access Granted",
        message: res.alreadyHasLogin
          ? "They can now sign into the Teacher workspace with their existing login."
          : "Teacher role added and an invite link is ready to copy.",
      });
      if (!res.alreadyHasLogin && res.invitationId && res.inviteUrl && res.invitePath) {
        return {
          invitationId: res.invitationId,
          targetUserId: res.teacherId,
          email: res.email,
          invitePath: res.invitePath,
          inviteUrl: res.inviteUrl,
          expiresAt: res.expiresAt ?? Date.now() + 7 * 24 * 60 * 60_000,
          deliveryState: res.deliveryState ?? "pending",
        };
      }
      return null;
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Update Failed",
        message: getUserFacingErrorMessage(err, "Could not grant teacher access."),
      });
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProvision = async (
    name: string,
    email: string,
    password: string,
    draft?: DraftClosure,
    parts?: { firstName: string; middleName?: string; lastName: string },
    joiningDay?: string,
  ): Promise<ProvisionResult> => {
    setIsSubmitting(true);
    try {
      const response = await createTeacher({
        schoolId,
        name: name.trim(),
        ...parts,
        email: email.trim().toLowerCase(),
        temporaryPassword: password.trim(),
        origin: window.location.origin,
        draftId: draft?.draftId,
        expectedDraftRevision: draft?.expectedRevision,
        joiningDay,
      });
      
      showNotice({ tone: "success", title: "Teacher Provisioned", message: `Account active for ${email}` });
      return response;
    } catch (err) {
      const message = getUserFacingErrorMessage(err, "Failed to provision account.");
      showNotice({
        tone: "error",
        title: message.toLowerCase().includes("already registered") || message.toLowerCase().includes("unique")
          ? "Account Exists"
          : "Provision Failed",
        message,
      });
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdate = async (id: string, name: string, email: string, parts?: { firstName: string; middleName: string | null; lastName: string }) => {
    setIsSaving(true);
    try {
      await updateTeacherProfile({ schoolId, teacherId: id as Id<"users">, name, email, ...parts });
      showNotice({ tone: "success", title: "Record Updated", message: "Teacher information saved." });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Update Failed",
        message: getUserFacingErrorMessage(err, "Failed to update record."),
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetPassword = async (id: string, password: string) => {
    setIsResetting(true);
    try {
      await resetTeacherPassword({ schoolId, teacherId: id, temporaryPassword: password } as never);
      showNotice({ tone: "success", title: "Password Updated", message: "New temporary password set." });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Update Failed",
        message: getUserFacingErrorMessage(err, "Failed to reset password."),
      });
    } finally {
      setIsResetting(false);
    }
  };

  const handleArchivePrompt = (teacher: TeacherRecord) => {
    const blockers = normalizeArchiveBlockers(teacher.archiveBlockers);
    if (blockers.length > 0) {
      showNotice({
        tone: "error",
        title: "Reassignment Required",
        message: getTeacherArchiveBlockerMessage(blockers),
      });
      return;
    }
    setTeacherToArchive(teacher);
  };

  const executeArchive = async () => {
    if (!teacherToArchive) return;
    setIsArchiving(true);
    try {
      await archiveTeacher({ teacherId: teacherToArchive._id, schoolId } as never);
      if (selectedTeacherId === teacherToArchive._id) {
        setSelectedTeacherId(null);
      }
      setTeacherToArchive(null);
      showNotice({ tone: "success", title: "Teacher Archived", message: "Active access deactivated. Historical records preserved." });
    } catch (err) {
      const message = getUserFacingErrorMessage(err, "Failed to deactivate record.");
      showNotice({
        tone: "error",
        title: message.toLowerCase().includes("reassign") || message.toLowerCase().includes("link")
          ? "Reassignment Required"
          : "Archive Failed",
        message,
      });
    } finally {
      setIsArchiving(false);
    }
  };

  if (teachers === undefined) {
    return (
      <div className="relative min-h-full lg:h-full w-full flex flex-col lg:overflow-hidden bg-ui-bg">
        <div className="relative flex-1 flex flex-col lg:flex-row-reverse min-h-0 lg:h-full lg:overflow-hidden">
          <aside className="w-full lg:w-[400px] xl:w-[420px] lg:h-full lg:overflow-hidden flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-ui-border bg-ui-surface backdrop-blur-xl p-4 md:p-5 shrink-0">
            <div className="animate-pulse space-y-6">
              <div className="h-64 rounded-xl bg-ui-surface-subtle" />
              <div className="h-20 rounded-xl bg-ui-surface-subtle" />
            </div>
          </aside>
          <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto px-4 py-6 md:px-10 md:py-12 custom-scrollbar">
            <div className="max-w-[1200px] mx-auto animate-pulse space-y-10">
              <div className="h-10 w-48 rounded-lg bg-ui-surface-subtle" />
              <div className="h-32 rounded-xl bg-ui-surface-subtle" />
              <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="h-40 rounded-xl bg-ui-surface-subtle" />
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-full lg:h-full w-full flex flex-col lg:overflow-hidden bg-ui-bg">
      <div className="absolute inset-0 bg-ui-bg pointer-events-none" />

      {/* Confirmation Modal for Archiving */}
      <ConfirmationModal
        isOpen={Boolean(teacherToArchive)}
        onClose={() => setTeacherToArchive(null)}
        onConfirm={executeArchive}
        title={`Archive ${teacherToArchive?.name || "Staff Member"}?`}
        description="This will deactivate their active access to the school workspace while preserving historical attendance, graded subject scores, and past records."
        confirmLabel="Archive Teacher"
        confirmVariant="danger"
        isLoading={isArchiving}
      />

      {/* Mobile Editor Sheet */}
      <AdminSheet
        isOpen={Boolean(selectedTeacherId) && isMobile}
        onClose={() => setSelectedTeacherId(null)}
        title="Edit Staff Member"
        description="Update faculty credentials and service status."
      >
        <div className="space-y-4">
          {schoolId && selectedTeacherId && (
            <StaffLifecyclePanel
              key={selectedTeacherId}
              schoolId={schoolId}
              userId={selectedTeacherId as Id<"users">}
            />
          )}
          {selectedTeacherWithArchiveState && (
            <TeacherEditForm
              teacher={selectedTeacherWithArchiveState}
              schoolId={schoolId}
              onUpdate={handleUpdate}
              onResetPassword={handleResetPassword}
              onArchive={() => handleArchivePrompt(selectedTeacherWithArchiveState)}
              onClose={() => setSelectedTeacherId(null)}
              isSaving={isSaving}
              isResetting={isResetting}
              isArchiveStatusLoading={isArchiveStatusLoading}
              variant="sheet"
              canEditProfile={canEditProfile}
              canResetPassword={canResetPassword}
              canArchive={canArchive}
              canManageTransfers={canManageTransfers}
            />
          )}
        </div>
      </AdminSheet>

      <div className="relative flex-1 flex flex-col lg:flex-row-reverse min-h-0 lg:h-full lg:overflow-hidden">
        {/* Sidebar Bucket - Locked & Pinned */}
        <aside className="w-full lg:w-[400px] xl:w-[420px] lg:h-full lg:overflow-hidden flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-ui-border bg-ui-bg p-3.5 min-[721px]:p-5 z-10 shrink-0">
          <div id="teacher-builder-section" className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-0.5 space-y-4">
            {selectedTeacherId && schoolId ? (
              <div className="hidden lg:block space-y-4">
                <StaffLifecyclePanel
                  key={selectedTeacherId}
                  schoolId={schoolId}
                  userId={selectedTeacherId as Id<"users">}
                />
                {selectedTeacherWithArchiveState && (
                  <TeacherEditForm
                    teacher={selectedTeacherWithArchiveState}
                    schoolId={schoolId}
                    onUpdate={handleUpdate}
                    onResetPassword={handleResetPassword}
                    onArchive={() => handleArchivePrompt(selectedTeacherWithArchiveState)}
                    onClose={() => setSelectedTeacherId(null)}
                    isSaving={isSaving}
                    isResetting={isResetting}
                    isArchiveStatusLoading={isArchiveStatusLoading}
                    canEditProfile={canEditProfile}
                    canResetPassword={canResetPassword}
                    canArchive={canArchive}
                    canManageTransfers={canManageTransfers}
                  />
                )}
                {!selectedTeacherWithArchiveState && (
                  <button
                    type="button"
                    className={`${lifecycleButton} w-full`}
                    onClick={() => setSelectedTeacherId(null)}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Close service profile
                  </button>
                )}
              </div>
            ) : canOnboard ? (
              <TeacherCreationForm
                onInvite={handleInvite}
                onProvision={handleProvision}
                onPromoteParent={handlePromoteParent}
                promotableParents={promotableParents ?? []}
                isSubmitting={isSubmitting}
                draftContext={draftContext}
              />
            ) : (
              <p className="text-sm text-ui-fg-muted">Select a teacher to view controls.</p>
            )}
          </div>
        </aside>

        {/* Main Bucket */}
        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto custom-scrollbar">
          <div className={workspaceContentClass}>
            <PageHeader className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
              tone="first-bell" eyebrow="People / Teachers" title="Teacher directory" description="Browse teachers and open a record to review or update it."
              actions={
                <MetricCard compact label="Teachers" value={String(teachers.length)} />
              }
            />

            {pendingTransfers && (pendingTransfers.incoming.length > 0 || pendingTransfers.outgoing.length > 0) && (
              <section className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-status-warning-fg">
                  Pending Branch Transfers
                </p>
                <div className="space-y-2">
                  {pendingTransfers.incoming.map((item) => {
                    const titleValue =
                      transferTitles[item.transferId] ?? item.targetDisplayTitle ?? "Teacher";
                    return (
                      <div key={item.transferId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-warning-border bg-ui-surface px-3 py-2.5">
                        <div className="text-xs space-y-1">
                          <p className="font-bold text-ui-fg">
                            {item.personName} <span className="font-normal text-ui-fg-muted">({item.personEmail})</span>
                          </p>
                          <p className="text-ui-fg-muted">
                            Incoming {item.mode === "permanent_move" ? "permanent move" : "shared assignment"} from {item.sourceSchoolName} · Role: <span className="font-semibold text-ui-fg">Teacher</span>
                            {item.reason ? ` · Reason: ${item.reason}` : ""}
                          </p>
                          {canOnboard && (
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-ui-fg-muted">
                              <span>Branch title:</span>
                              <input
                                type="text"
                                value={titleValue}
                                onChange={(e) =>
                                  setTransferTitles((prev) => ({
                                    ...prev,
                                    [item.transferId]: e.target.value,
                                  }))
                                }
                                placeholder="Teacher"
                                className="h-7 w-44 rounded-md border border-ui-border bg-ui-surface-subtle px-2 text-xs font-medium text-ui-fg outline-none focus:border-ui-accent-fg focus:bg-ui-surface"
                              />
                            </label>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {canOnboard && (
                            <button
                              type="button"
                              onClick={() => {
                                void acceptBranchTransfer({
                                  transferId: item.transferId,
                                  schoolId,
                                  targetRole: "teacher",
                                  targetDisplayTitle: titleValue.trim() || "Teacher",
                                })
                                  .then(() => showNotice({ tone: "success", title: "Transfer Accepted", message: `${item.personName} now has access to this branch.` }))
                                  .catch((err) => showNotice({ tone: "error", title: "Accept Failed", message: getUserFacingErrorMessage(err, "Could not accept transfer.") }));
                              }}
                              className="h-8 rounded-lg bg-ui-accent px-3 text-[11px] font-bold text-ui-accent-contrast hover:brightness-95"
                            >
                              Accept
                            </button>
                          )}
                          {canManageTransfers && (
                            <button
                              type="button"
                              onClick={() => {
                                void cancelBranchTransfer({ transferId: item.transferId, schoolId })
                                  .then(() => showNotice({ tone: "success", title: "Transfer Rejected", message: "Transfer request rejected." }))
                                  .catch((err) => showNotice({ tone: "error", title: "Action Failed", message: getUserFacingErrorMessage(err, "Could not reject transfer.") }));
                              }}
                              className="h-8 rounded-lg border border-ui-border bg-ui-surface px-3 text-[11px] font-bold text-ui-fg hover:bg-ui-surface-subtle"
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {pendingTransfers.outgoing.map((item) => (
                    <div key={item.transferId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ui-border bg-ui-surface px-3 py-2.5">
                      <div className="text-xs">
                        <p className="font-bold text-ui-fg">{item.personName}</p>
                        <p className="text-ui-fg-muted">
                          Waiting for {item.destinationSchoolName} to accept {item.mode === "permanent_move" ? "permanent move" : "shared assignment"}
                        </p>
                      </div>
                      {canManageTransfers && (
                        <button
                          type="button"
                          onClick={() => {
                            void cancelBranchTransfer({ transferId: item.transferId, schoolId })
                              .then(() => showNotice({ tone: "success", title: "Transfer Cancelled", message: "Pending branch transfer cancelled." }))
                              .catch((err) => showNotice({ tone: "error", title: "Cancel Failed", message: getUserFacingErrorMessage(err, "Could not cancel transfer.") }));
                          }}
                          className="h-8 rounded-lg border border-ui-border bg-ui-surface px-3 text-[11px] font-bold text-ui-fg hover:bg-ui-surface-subtle"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {schoolId && (
              <WorkspacePanel compact title="Teaching staff">
                <div className="border-t border-ui-border p-3 sm:p-4">
                  <StaffServiceDirectory
                    schoolId={schoolId}
                    role="teacher"
                    selectedUserId={selectedTeacherId}
                    onSelect={setSelectedTeacherId}
                  />
                </div>
              </WorkspacePanel>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
