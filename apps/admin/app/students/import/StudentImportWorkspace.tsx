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
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)]" eyebrow="People / Student import" title="Student records" description="Stage and review spreadsheet rows before adding them to the school records." />
      {schoolBranding === undefined ? (
        <div className="flex min-h-48 items-center justify-center"><MeloLoader message="Loading school access…" /></div>
      ) : !schoolBranding ? (
        <p role="alert" className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-sm text-status-warning-fg">You need an active school admin account to import student records.</p>
      ) : (
        <>
          <ol aria-label="Import steps" className="grid divide-y divide-ui-border rounded-xl border border-ui-border bg-ui-surface text-sm font-bold sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {['Upload files', 'Review and approve rows', 'Confirm import'].map((step, index) => (
              <li key={step} className="flex items-center gap-2 px-3 py-2.5"><span className="rounded-md bg-ui-surface-subtle px-2 py-1 text-xs tabular-nums text-ui-fg-muted">{index + 1}</span>{step}</li>
            ))}
          </ol>
          <div className={styles.workbench}>
            <DataMigrationWorkbench schoolId={schoolBranding.schoolId} mode="school_admin" onSuccess={() => router.push("/academic/students")} />
          </div>
        </>
      )}
    </main>
  );
}
