"use client";

import dynamic from "next/dynamic";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { MeloLoader } from "@school/shared";
import { PageHeader, workspaceContentClass } from "@school/ui";
import { useOptionalAuth } from "@/AuthProvider";
import { useSchoolBranding } from "@/StaffWorkspace";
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
        <MeloLoader message="Loading migration workbench…" />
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

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Student import" title="Import student records" description="Stage and review spreadsheet rows before adding them to school records." />
      {isLoading ? (
        <div className="flex min-h-48 items-center justify-center"><MeloLoader message="Loading school access…" /></div>
      ) : !resolvedSchoolId ? (
        <p role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">You need an active school admin account to import student records.</p>
      ) : (
        <div className={styles.workbench}>
          <DataMigrationWorkbench schoolId={resolvedSchoolId} mode="school_admin" embedded onSuccess={() => router.push("/academic/students")} />
        </div>
      )}
    </div>
  );
}
