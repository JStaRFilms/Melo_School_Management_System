"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspacePrimaryClass } from "@school/ui";
import { StaffServiceDirectory } from "../../admin/components/StaffServiceDirectory";
import { PendingTeacherTransfers, PendingTeacherTransfersSummary } from "./components/PendingTeacherTransfers";
import { TeacherOnboardingDrawer } from "./components/TeacherOnboardingDrawer";
import { TeacherWorkspaceDrawer } from "./components/TeacherWorkspaceDrawer";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";

type Panel = { kind: "add" | "transfers" } | { kind: "teacher"; userId: Id<"users"> };

export default function TeachersPage() {
  return <Suspense fallback={<p role="status">Loading teachers…</p>}><TeachersSelection /></Suspense>;
}

function TeachersSelection() {
  const { workspaceAccess } = useAuth();
  const linkedUserId = useSearchParams().get("userId");
  if (workspaceAccess?.state !== "ready") return null;
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  return <TeachersWorkspace key={JSON.stringify([schoolId, linkedUserId])} schoolId={schoolId} linkedUserId={linkedUserId} />;
}

function TeachersWorkspace({ schoolId, linkedUserId }: { schoolId: Id<"schools">; linkedUserId: string | null }) {
  const { workspaceAccess } = useAuth();
  const canOnboard = hasEffectiveCapability(workspaceAccess, "staff.onboard");
  const canManageTransfers = canOnboard || hasEffectiveCapability(workspaceAccess, "staff.assignments.manage");
  const teachers = useQuery(api.functions.academic.academicSetup.listTeachers, { schoolId });
  const transfers = useQuery(api.functions.academic.staffTransfers.listTeacherBranchTransfers, { schoolId });
  const hasTransfers = Boolean(transfers && (transfers.incoming.length || transfers.outgoing.length));
  // Match a URL selection against the branch's active teachers before requesting a staff record.
  const linkedTeacher = linkedUserId ? teachers?.find(teacher => teacher._id === linkedUserId) : undefined;
  const [panelChoice, setPanel] = useState<Panel | null>();
  const panel = panelChoice === undefined && linkedTeacher ? { kind: "teacher" as const, userId: linkedTeacher._id } : panelChoice;
  const selectedUserId = panel?.kind === "teacher" ? panel.userId : null;
  const close = () => setPanel(null);

  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="People" title="Teachers"
        description="Find a teacher and open their record to review or make changes."
        actions={canOnboard && <button type="button" className={workspacePrimaryClass} aria-haspopup="dialog" onClick={() => setPanel({ kind: "add" })}>
          <Plus className="size-4" aria-hidden="true" /> Add teacher
        </button>}
      />

      {teachers && (
        <p className="text-xs font-semibold text-ui-fg-muted">
          <strong className="tabular-nums text-ui-fg">{teachers.length}</strong> active {teachers.length === 1 ? "teacher" : "teachers"}
        </p>
      )}
      {hasTransfers && transfers && (
        <PendingTeacherTransfersSummary transfers={transfers} onOpen={() => setPanel({ kind: "transfers" })} />
      )}

      <WorkspacePanel compact title="Teacher directory">
        <div className="border-t border-ui-border p-3 sm:p-4">
          <StaffServiceDirectory schoolId={schoolId} role="teacher" opensDialog selectedUserId={selectedUserId}
            onSelect={userId => setPanel({ kind: "teacher", userId })} />
        </div>
      </WorkspacePanel>

      {panel?.kind === "add" && canOnboard && <TeacherOnboardingDrawer schoolId={schoolId} onClose={close} />}
      {panel?.kind === "transfers" && transfers && (
        <PendingTeacherTransfers schoolId={schoolId} transfers={transfers} canOnboard={canOnboard}
          canManageTransfers={canManageTransfers} onClose={close} />
      )}
      {selectedUserId && (
        <TeacherWorkspaceDrawer key={selectedUserId} schoolId={schoolId} userId={selectedUserId}
          teacher={teachers?.find(teacher => teacher._id === selectedUserId)} canOnboard={canOnboard}
          canManageTransfers={canManageTransfers} hasTransfers={hasTransfers} onClose={close}
          onReviewTransfers={() => setPanel({ kind: "transfers" })} />
      )}
    </main>
  );
}
