"use client";

import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { api } from "@school/convex/_generated/api";
import { DataMigrationWorkbench, MeloLoader } from "@school/shared";
import { PageHeader, workspaceContentClass } from "@school/ui";
import styles from "./student-import.module.css";

export function StudentImportWorkspace() {
  const router = useRouter();
  const schoolBranding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    {},
  );

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Student import" title="Import student records" description="Stage and review spreadsheet rows before adding them to school records." />
      {schoolBranding === undefined ? (
        <div className="flex min-h-48 items-center justify-center"><MeloLoader message="Loading school access…" /></div>
      ) : !schoolBranding ? (
        <p role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">You need an active school admin account to import student records.</p>
      ) : (
        <div className={styles.workbench}>
          <DataMigrationWorkbench schoolId={schoolBranding.schoolId} mode="school_admin" embedded onSuccess={() => router.push("/academic/students")} />
        </div>
      )}
    </div>
  );
}
