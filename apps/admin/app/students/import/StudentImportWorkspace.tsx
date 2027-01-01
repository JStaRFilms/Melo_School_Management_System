"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { hasAdminRouteCapability, MeloLoader } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { studentWorkspaceHref } from "../../academic/students/student-workspace-links";
import styles from "./student-import.module.css";

const DataMigrationWorkbench = dynamic(
  () =>
    import("@school/shared/components/migration").then(
      (mod) => mod.DataMigrationWorkbench,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-48 items-center justify-center">
        <MeloLoader message="Loading student imports…" />
      </div>
    ),
  },
);

export function StudentImportWorkspace() {
  const router = useRouter();
  const { workspaceAccess, session } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const schoolId = access?.branch.schoolId;
  const studentsHref = studentWorkspaceHref("students");
  const canOpenStudents = hasAdminRouteCapability(studentsHref, access);

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="People / Student import" title="Import student records"
        description="Upload and review spreadsheet rows. School records change only when you confirm the approved import."
        actions={canOpenStudents && <Link className={workspaceControlClass} href={studentsHref}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to students
        </Link>} />
      {!workspaceAccess ? (
        <div className="flex min-h-48 items-center justify-center"><MeloLoader message="Loading school access…" /></div>
      ) : !schoolId || !access || !access.compatibility.legacyIsSchoolAdmin || !hasAdminRouteCapability("/students/import", access) ? (
        <p role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">You need an active school admin account to import student records.</p>
      ) : (
        <div className={styles.workbench}>
          <DataMigrationWorkbench key={`${schoolId}:${access.compatibility.legacyUserId}:${session?.user.id}`} schoolId={schoolId} mode="school_admin" embedded onSuccess={canOpenStudents ? () => router.push(studentsHref) : undefined} />
        </div>
      )}
    </div>
  );
}
