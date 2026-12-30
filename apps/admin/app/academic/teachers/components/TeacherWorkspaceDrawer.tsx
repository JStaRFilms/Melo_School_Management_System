"use client";

import { useId, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog, WorkspaceProfileIdentity, WorkspaceTabStrip, workspaceControlClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { LifecycleStatusBadge } from "@/components/lifecycle/LifecycleHistory";
import { lifecycleDangerButton } from "@/components/lifecycle/LifecycleContextFields";
import { StaffLifecyclePanel } from "../../../admin/components/StaffLifecyclePanel";
import { TeacherEditForm, type TeacherWorkspaceSection } from "./TeacherEditForm";
import type { TeacherRecord } from "@/types";

const staff = api.functions.academic.academicSetup;
const workspaceTabs = [
  { value: "profile", label: "Profile" },
  { value: "access", label: "Access" },
  { value: "service", label: "Service" },
  { value: "branches", label: "Branches" },
] as const;

export function TeacherWorkspaceDrawer({ schoolId, userId, teacher, canOnboard, canManageTransfers, hasTransfers, onClose, onReviewTransfers }: {
  schoolId: Id<"schools">;
  userId: Id<"users">;
  teacher?: TeacherRecord;
  canOnboard: boolean;
  canManageTransfers: boolean;
  hasTransfers: boolean;
  onClose: () => void;
  onReviewTransfers: () => void;
}) {
  const { workspaceAccess } = useAuth();
  const profile = useQuery(staff.getStaffServiceProfile, { schoolId, userId });
  const canEditProfile = Boolean(teacher) && profile?.isArchived === false && hasEffectiveCapability(workspaceAccess, "staff.profiles.edit");
  const canResetPassword = hasEffectiveCapability(workspaceAccess, "staff.password.reset");
  const canArchive = hasEffectiveCapability(workspaceAccess, "staff.account.suspend") && profile?.isArchived === false;
  const showBranches = canManageTransfers || hasTransfers;
  const tabs = showBranches ? workspaceTabs : workspaceTabs.filter(tab => tab.value !== "branches");
  const [selectedTab, setSelectedTab] = useState<TeacherWorkspaceSection>();
  const activeTab = tabs.some(tab => tab.value === selectedTab) && selectedTab
    ? selectedTab : profile?.status === "departed" ? "service" : "profile";
  const tabId = useId();
  const [busy, setBusy] = useState<"save" | "reset" | "archive">();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const blockers = useQuery(staff.getTeacherArchiveBlockers,
    activeTab === "service" && canArchive ? { schoolId, teacherId: userId } : "skip");
  const update = useAction(staff.updateTeacherProfile);
  const reset = useAction(staff.resetTeacherPassword);
  const archive = useMutation(staff.archiveTeacher);

  const scope = { schoolId, teacherId: userId };
  async function submit(action: NonNullable<typeof busy>, task: () => Promise<unknown>, success: string, failure: string) {
    setBusy(action);
    try {
      await task();
      appToast.success(success);
      if (action === "archive") onClose();
    } catch (error) {
      appToast.error(failure, { description: getUserFacingErrorMessage(error, "Try again.") });
    } finally {
      setBusy(undefined);
    }
  }

  const record = profile && { ...teacher, _id: userId, name: profile.name, email: profile.email, archiveBlockers: blockers };
  const isActive = profile?.status === "active" && !profile.isArchived;
  return (
    <WorkspaceDialog title={profile ? `Teacher record: ${profile.name}` : "Teacher record"} placement="right" wide scrollBody onClose={onClose}
      closeDisabled={Boolean(busy)} headerContent={profile && <>
        <div className="px-4 pb-3">
          <WorkspaceProfileIdentity heading="h3" name={profile.name} photoUrl={null} detail={profile.email}
            badge={<LifecycleStatusBadge status={profile.status} />} />
        </div>
        <WorkspaceTabStrip id={tabId} label="Teacher record sections" tabs={tabs} active={activeTab} onSelect={setSelectedTab} />
      </>}>
      {!profile || !record ? <p role="status" className="text-sm text-ui-fg-muted">Loading teacher record…</p> : <>
        <div id={`${tabId}-${activeTab}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${activeTab}`} tabIndex={0} className="space-y-4">
          {activeTab === "profile" && <>
            <h4 className="text-base font-extrabold">Profile &amp; signature</h4>
            {!canEditProfile && <dl className="space-y-2 text-sm">
              <div><dt className="text-xs font-semibold text-ui-fg-muted">Full name</dt><dd>{profile.name}</dd></div>
              <div><dt className="text-xs font-semibold text-ui-fg-muted">Email address</dt><dd className="break-all">{profile.email}</dd></div>
            </dl>}
          </>}
          {activeTab === "access" && <>
            <h4 className="text-base font-extrabold">Login &amp; invitations</h4>
            {!isActive && <p className="text-sm text-ui-fg-muted">This teacher is not in active service. Review access in the Service tab before rehiring.</p>}
          </>}
          {activeTab === "service" && <StaffLifecyclePanel schoolId={schoolId} userId={userId} inWorkspace />}
          {activeTab === "branches" && <>
            <h4 className="text-base font-extrabold">Branch assignments</h4>
            {!isActive && <p className="text-sm text-ui-fg-muted">Only active teachers can move or teach at another branch.</p>}
            {hasTransfers && <button type="button" className={workspaceControlClass} onClick={onReviewTransfers}>Review pending branch transfers</button>}
          </>}
          {!profile.isArchived && <TeacherEditForm teacher={record} schoolId={schoolId} section={activeTab}
            canEditProfile={canEditProfile} canManageInvitations={Boolean(isActive && canOnboard)}
            canResetPassword={Boolean(isActive && canResetPassword)} canArchive={canArchive} canManageTransfers={Boolean(isActive && canManageTransfers)}
            isSaving={busy === "save"} isResetting={busy === "reset"} isArchiveStatusLoading={canArchive && blockers === undefined}
            onUpdate={(_, name, email, parts) => submit("save", () => update({ ...scope, name, email, ...parts }), "Profile saved", "Could not save profile")}
            onResetPassword={(_, temporaryPassword) => submit("reset", () => reset({ ...scope, temporaryPassword }), "Temporary password updated", "Could not reset password")}
            onArchive={() => { if (blockers?.length === 0) setConfirmArchive(true); }} onClose={onClose}
          />}
        </div>
        {tabs.filter(tab => tab.value !== activeTab).map(({ value }) => <div key={value} id={`${tabId}-${value}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${value}`} hidden />)}
      </>}
      {confirmArchive && profile && <WorkspaceDialog title={`Archive ${profile.name}?`}
        description="This deactivates school access and keeps past records. It does not record a departure or remove Family Portal access."
        onClose={() => setConfirmArchive(false)} closeDisabled={busy === "archive"} scrollBody>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => setConfirmArchive(false)}>Cancel</button>
          <button type="button" className={lifecycleDangerButton} disabled={Boolean(busy) || blockers?.length !== 0}
            onClick={() => void submit("archive", () => archive(scope), "Teacher archived", "Could not archive teacher")}>{busy === "archive" ? "Archiving…" : "Archive teacher"}</button>
        </div>
      </WorkspaceDialog>}
    </WorkspaceDialog>
  );
}
