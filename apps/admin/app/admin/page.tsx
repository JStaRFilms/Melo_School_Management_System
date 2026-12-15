"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { MetricCard, PageHeader, workspaceContentClass } from "@school/ui";
import { AdminCreationForm } from "./components/AdminCreationForm";
import { LeadProtectionSection } from "./components/LeadProtectionSection";
import { StaffDirectorySection } from "./components/StaffDirectorySection";
import { TeacherPromotionSection } from "./components/TeacherPromotionSection";
import { AdminDirectorySection } from "./components/AdminDirectorySection";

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
      <div className={workspaceContentClass}>
        <div className="animate-pulse space-y-12">
          <div className="space-y-4">
            <div className="h-10 w-48 rounded-lg bg-ui-surface-subtle" />
          </div>
          <div className="grid gap-10 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-12">
              <div className="h-64 rounded-xl bg-ui-surface-subtle" />
              <div className="h-96 rounded-xl bg-ui-surface-subtle" />
            </div>
            <div className="space-y-10">
              <div className="h-48 rounded-xl bg-ui-surface-subtle" />
              <div className="h-48 rounded-xl bg-ui-surface-subtle" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="lg:h-full lg:min-h-0 lg:overflow-hidden flex flex-col bg-ui-bg">
      <nav aria-label="Governance" className="flex flex-wrap gap-4 border-b bg-ui-surface py-3 text-sm">
        {hasEffectiveCapability(workspaceAccess, "audit.group.view") && <Link className="underline" href="/admin/group">School group</Link>}
        {(hasEffectiveCapability(workspaceAccess, "staff.permissions.manage") || hasEffectiveCapability(workspaceAccess, "permissions.manage")) && <Link className="underline" href="/admin/permissions">Staff permissions</Link>}
        {(hasEffectiveCapability(workspaceAccess, "audit.branch.view") || hasEffectiveCapability(workspaceAccess, "audit.view")) && <Link className="underline" href="/admin/audit">Audit explorer</Link>}
      </nav>
      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar {
          width: 5px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: transparent;
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(15, 23, 42, 0.15);
          border-radius: 10px;
        }
      `}} />

      <div className="flex-1 flex flex-col lg:flex-row-reverse lg:overflow-hidden">
        {/* Sidebar Bucket */}
        <aside className="w-full lg:w-[400px] lg:h-full lg:overflow-y-auto border-t lg:border-t-0 lg:border-l border-ui-border bg-ui-bg custom-scrollbar shrink-0">
          <div className="p-3.5 min-[721px]:p-5 space-y-4">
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

            <div className="pt-4 border-t border-ui-border p-1">
              <h4 className="text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
                Audit Trail
              </h4>
              <p className="mt-1 text-[10px] leading-relaxed font-medium text-ui-fg-muted">
                Actions are logged and immutable.
              </p>
            </div>
            
            <LeadProtectionSection leadAdmin={leadAdmin} />
          </div>
        </aside>

        {/* Main Bucket */}
        <main className="min-w-0 flex-1 lg:h-full lg:overflow-y-auto custom-scrollbar lg:[scrollbar-gutter:stable]">
          <div className={workspaceContentClass}>
            <PageHeader className="[&_h1]:font-[family-name:var(--melo-font-ui)]"
              tone="first-bell" eyebrow="People / Staff" title="School staff" description="Manage staff and admin access."
              actions={
                <div className="grid max-w-xl grid-cols-3 gap-2">
                  <MetricCard compact label="Admin accounts" value={String(data.admins.length)} />
                  <MetricCard compact label="Active admins" value={String(activeAdmins.length)} />
                  <MetricCard compact label="Direct reports" value={String(viewerDirectReports)} />
                </div>
              }
            />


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

            {schoolId && <StaffDirectorySection schoolId={schoolId} />}
          </div>
        </main>
      </div>
    </div>
  );
}
