"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { hasAdminRouteCapability, MeloLoader } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useOptionalAuth } from "@/AuthProvider";
import { useSchoolBranding } from "@/StaffWorkspace";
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
  const auth = useOptionalAuth();
  const { provided: hasShellBranding, schoolBranding: shellBranding } = useSchoolBranding();
  const authSchoolId =
    auth?.workspaceAccess?.state === "ready"
      ? (auth.workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const shouldQueryFallback = !hasShellBranding && !authSchoolId;
  const fallbackBranding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    shouldQueryFallback ? {} : "skip",
  );
  const resolvedSchoolId =
    shellBranding?.schoolId ?? authSchoolId ?? fallbackBranding?.schoolId;
  const isLoading = shouldQueryFallback
    ? fallbackBranding === undefined
    : hasShellBranding && !authSchoolId && shellBranding === undefined;

  const studentsHref = studentWorkspaceHref("students");
  const canOpenStudents = hasAdminRouteCapability(studentsHref, auth?.workspaceAccess);

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="People / Student import" title="Import student records"
        description="Upload and review spreadsheet rows. School records change only when you confirm the approved import."
        actions={canOpenStudents && <Link className={workspaceControlClass} href={studentsHref}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to students
        </Link>} />
      {isLoading ? (
        <div className="flex min-h-48 items-center justify-center"><MeloLoader message="Loading school access…" /></div>
      ) : !resolvedSchoolId ? (
        <p role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">You need an active school admin account to import student records.</p>
      ) : (
        <div className={styles.workbench}>
          <DataMigrationWorkbench schoolId={resolvedSchoolId} mode="school_admin" embedded onSuccess={canOpenStudents ? () => router.push(studentsHref) : undefined} />
        </div>
      )}
    </div>
  );
}
