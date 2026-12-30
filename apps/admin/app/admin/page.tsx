"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { MetricCard, PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { AdminCreationForm } from "./components/AdminCreationForm";
import { LeadProtectionSection } from "./components/LeadProtectionSection";
import { StaffDirectorySection } from "./components/StaffDirectorySection";
import { TeacherPromotionSection } from "./components/TeacherPromotionSection";
import { AdminDirectorySection } from "./components/AdminDirectorySection";

const directoryLayoutClass = "grid min-w-0 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)]";

type TeacherRecord = {
  _id: string;
  name: string;
  email: string;
  createdAt: number;
};

export default function AdminManagementPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <AdminManagementContent key={schoolId} schoolId={schoolId} /> : null;
}

function AdminManagementContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const { workspaceAccess } = useAuth();
  const canManagePermissions =
    hasEffectiveCapability(workspaceAccess, "staff.permissions.manage") ||
    hasEffectiveCapability(workspaceAccess, "permissions.manage");
  const canOnboardAdmins =
    hasEffectiveCapability(workspaceAccess, "staff.onboard") &&
    (workspaceAccess?.state === "ready" &&
    workspaceAccess.compatibility?.permissionManaged
      ? canManagePermissions && workspaceAccess.membership?.isProprietor === true
      : true);
  const canSuspendAdmins = hasEffectiveCapability(workspaceAccess, "staff.account.suspend");
  const data = useQuery(api.functions.academic.adminLeadership.listSchoolAdmins, { schoolId });
  const teachers = useQuery(
    "functions/academic/academicSetup:listTeachers" as never,
    canManagePermissions ? { schoolId } as never : "skip",
  ) as TeacherRecord[] | undefined;

  const showNotice = (notice: { tone: "success" | "error"; title?: string; message: string }) => {
    const title = notice.title ?? (notice.tone === "success" ? "Success" : "Something went wrong");

    if (notice.tone === "success") {
      appToast.success(title, { description: notice.message });
      return;
    }

    appToast.error(title, { description: notice.message });
  };

  const activeAdmins =
    data?.admins.filter(
      (admin) => !admin.isArchived && (admin.employmentStatus ?? "active") === "active",
    ) ?? [];
  const leadAdmin = data?.leadAdmin ?? null;
  const viewerUserId = data?.viewerUserId ?? null;
  const viewerIsLead = Boolean(viewerUserId && leadAdmin && viewerUserId === leadAdmin._id);
  const viewerDirectReports =
    activeAdmins.filter((admin) => admin.managerUserId === viewerUserId).length;

  const runAdminAction = async (
    adminId: string,
    action: () => Promise<unknown>,
    successMessage: string,
    failureTitle: string,
    fallbackMessage: string
  ) => {
    try {
      await action();
      showNotice({
        tone: "success",
        title: successMessage,
        message: "Updated successfully.",
      });
    } catch (error) {
      showNotice({
        tone: "error",
        title: failureTitle,
        message: getUserFacingErrorMessage(error, fallbackMessage),
      });
    }
  };

  if (data === undefined) {
    return (
      <main className={workspaceContentClass} aria-busy="true">
        <p className="sr-only" role="status">Loading school staff…</p>
        <div className="space-y-3 motion-safe:animate-pulse" aria-hidden="true">
          <div className="h-9 w-48 rounded-lg bg-ui-border" />
          <div className="h-3 w-56 rounded bg-ui-border" />
        </div>
        <div className={`${directoryLayoutClass} motion-safe:animate-pulse`} aria-hidden="true">
          <div className="grid gap-3.5">
            <div className="space-y-3.5 rounded-xl border border-ui-border bg-ui-surface p-3.5">
              <div className="h-5 w-32 rounded bg-ui-border" />
              <div className="h-24 rounded-lg bg-ui-border" />
            </div>
            <div className="space-y-3.5 rounded-xl border border-ui-border bg-ui-surface p-3.5">
              <div className="h-5 w-24 rounded bg-ui-border" />
              <div className="h-24 rounded-lg bg-ui-border" />
            </div>
          </div>
          <div className="space-y-3.5 rounded-xl border border-ui-border bg-ui-surface p-3.5">
            <div className="h-5 w-36 rounded bg-ui-border" />
            <div className="h-12 rounded-lg bg-ui-border" />
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={workspaceContentClass}>
      <PageHeader
        tone="first-bell"
        eyebrow="People / Staff"
        title="School staff"
        description="Manage staff and admin access."
        actions={
          <div className="grid max-w-xl grid-cols-3 gap-2">
            <MetricCard compact label="Admin accounts" value={String(data.admins.length)} />
            <MetricCard compact label="Active admins" value={String(activeAdmins.length)} />
            <MetricCard compact label="Direct reports" value={String(viewerDirectReports)} />
          </div>
        }
      />
      <nav aria-label="Governance" className="flex flex-wrap gap-2 empty:hidden">
        {hasEffectiveCapability(workspaceAccess, "audit.group.view") && (
          <Link href="/admin/group" className={workspaceControlClass}>School group</Link>
        )}
        {canManagePermissions && (
          <Link href="/admin/permissions" className={workspaceControlClass}>Staff permissions</Link>
        )}
        {(hasEffectiveCapability(workspaceAccess, "audit.branch.view") ||
          hasEffectiveCapability(workspaceAccess, "audit.view")) && (
          <Link href="/admin/audit" className={workspaceControlClass}>Audit explorer</Link>
        )}
      </nav>
      <div className={directoryLayoutClass}>
        <div className="grid min-w-0 gap-3.5">
          <AdminDirectorySection
            admins={data.admins}
            schoolId={schoolId}
            viewerUserId={viewerUserId}
            viewerIsLead={viewerIsLead}
            leadAdminId={leadAdmin?._id ?? null}
            canManagePermissions={canManagePermissions}
            canSuspendAdmins={canSuspendAdmins}
            onRunAction={runAdminAction}
          />
          <StaffDirectorySection schoolId={schoolId} />
        </div>
        <aside aria-label="Admin access" className="grid min-w-0 gap-3.5">
          {canOnboardAdmins && (
            <AdminCreationForm
              schoolId={schoolId}
              onSuccess={(msg) =>
                showNotice({ tone: "success", title: "Success", message: msg })
              }
              onError={(title, msg) =>
                showNotice({ tone: "error", title, message: msg })
              }
            />
          )}
          {canManagePermissions && (
            <TeacherPromotionSection
              schoolId={schoolId}
              teachers={teachers ?? []}
              onSuccess={(msg) =>
                showNotice({ tone: "success", title: "Success", message: msg })
              }
              onError={(title, msg) =>
                showNotice({ tone: "error", title, message: msg })
              }
            />
          )}
          <WorkspacePanel compact title="School access summary">
            <div className="grid gap-3.5 border-t border-ui-border p-3.5">
              <div>
                <h3 className="text-sm font-bold text-ui-fg">Audit trail</h3>
                <p className="mt-0.5 text-xs text-ui-fg-muted">Actions are logged and immutable.</p>
              </div>
              <LeadProtectionSection leadAdmin={leadAdmin} />
            </div>
          </WorkspacePanel>
        </aside>
      </div>
    </main>
  );
}
