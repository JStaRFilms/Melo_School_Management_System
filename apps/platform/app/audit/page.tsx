"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  useConvex,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  AuditExplorerView,
  EMPTY_AUDIT_FILTERS,
  exportAudit,
  formatBranchName,
  type AuditFilters,
} from "@school/shared";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformPrivateFields, PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";

const audit = api.functions.academic.audit;

export default function PlatformAuditPage() {
  const auth = useAuth();

  if (!isConvexConfigured()) {
    return (
      <div className={workspaceContentClass}>
        <PageHeader tone="first-bell" eyebrow="Platform / Audit" title="Audit" />
        <WorkspacePanel title="Audit unavailable">
          <p role="alert" className="p-4 text-sm text-ui-fg-muted">This workspace is not connected to the audit log.</p>
        </WorkspacePanel>
      </div>
    );
  }

  if (auth.isLoading) {
    return (
      <div role="status" className="py-12 text-center text-ui-fg-muted text-sm">
        Loading audit workspace…
      </div>
    );
  }

  if (!auth.isPlatformAdmin) {
    return (
      <div className="p-8 text-center">
        <h1 className="text-xl font-bold text-ui-fg">Permission Denied</h1>
        <p className="mt-2 text-sm text-ui-fg-muted">
          Super Admin platform authority is required to view the platform audit log.
        </p>
        <Link
          className="mt-4 inline-block text-sm font-semibold text-ui-accent-fg hover:underline"
          href="/schools"
        >
          Return to Schools
        </Link>
      </div>
    );
  }

  return <PlatformAuditWorkspace />;
}

function PlatformAuditWorkspace() {
  const schools = usePaginatedQuery(
    api.functions.academic.groups.listLinkableSchools,
    {},
    { initialNumItems: 50 },
  );

  const [schoolId, setSchoolId] = useState<Id<"schools">>();
  const { enabled } = useStreamPrivacy();
  const selectedSchool = schools.results.find(school => school.schoolId === schoolId);

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Platform / Audit" title="Audit"
        description="Review Platform actions. School operational records aren’t included." />
      <WorkspacePanel title="School scope" compact>
        <div className="flex flex-col items-start gap-2 px-3 pb-3 sm:flex-row sm:items-end sm:px-4 sm:pb-4">
          <label className="grid w-full min-w-0 gap-1 text-sm font-bold sm:max-w-sm">
            School
            <select
              className={`${workspaceInputClass} max-sm:text-base`}
              value={schoolId ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                setSchoolId(schools.results.find(school => school.schoolId === value)?.schoolId);
              }}
            >
              <option value="">All platform schools</option>
              {schools.results.map((school, index) => (
                <option key={school.schoolId} value={school.schoolId}>
                  {enabled ? `School ${index + 1}` : `${formatBranchName(school)} (${school.slug})`}
                </option>
              ))}
            </select>
          </label>
          {enabled && selectedSchool && <p className="text-xs">
            <PlatformRedactable id={`${selectedSchool.schoolId}:audit-filter`} kind="name" value={`${formatBranchName(selectedSchool)} (${selectedSchool.slug})`} />
          </p>}
          {(schools.status === "CanLoadMore" || schools.status === "LoadingMore") && (
            <button type="button" className={workspaceControlClass} disabled={schools.status === "LoadingMore"}
              onClick={() => schools.loadMore(25)}>
              {schools.status === "LoadingMore" ? "Loading schools…" : "Load more schools"}
            </button>
          )}
        </div>
      </WorkspacePanel>
      <PlatformAuditResults key={schoolId ?? "all"} schoolId={schoolId} />
    </div>
  );
}

function PlatformAuditResults({ schoolId }: { schoolId?: Id<"schools"> }) {
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const { enabled } = useStreamPrivacy();
  const scope = { kind: "platform" as const };
  const access = useQuery(audit.getAuditAccess, { scope });
  const client = useConvex();
  const journal = useMutation(audit.recordAuditExport);

  const args = {
    scope,
    branchId: schoolId,
    search: filters.search || undefined,
    module: filters.module || undefined,
    action: filters.action || undefined,
    actor: filters.actor || undefined,
    target: filters.target || undefined,
    startDate: filters.startDate
      ? Date.parse(`${filters.startDate}T00:00:00Z`)
      : undefined,
    endDate: filters.endDate
      ? Date.parse(`${filters.endDate}T23:59:59.999Z`)
      : undefined,
  };

  const events = usePaginatedQuery(audit.queryAuditPage, args, {
    initialNumItems: 50,
  });

  useEffect(() => {
    if (events.status === "CanLoadMore" && events.results.length < 50)
      events.loadMore(50);
  }, [events.status, events.results.length, events.loadMore]);

  if (!access) {
    return (
      <div role="status" className="rounded-xl border border-ui-border bg-ui-surface p-4 text-sm text-ui-fg-muted">
        Checking audit access…
      </div>
    );
  }

  return (
    <AuditExplorerView
      tone="first-bell"
      rows={events.results}
      loading={events.status === "LoadingFirstPage"}
      canLoadMore={events.status === "CanLoadMore"}
      loadingMore={events.status === "LoadingMore"}
      onLoadMore={() => events.loadMore(50)}
      modules={access.modules}
      onApply={setFilters}
      canCsv={access.canCsv}
      canPdf={access.canPdf && !enabled}
      renderIdentity={(value, field, row) => value && <PlatformRedactable id={`${row.id}:${field}`} value={value} kind={/^\S+@\S+\.\S+$/.test(value) ? "email" : "name"} />}
      wrapIdentityFilter={(label, field) => <PlatformPrivateFields label={label}>{field}</PlatformPrivateFields>}
      scopeConfigured={access.scopeConfigured}
      scopeNote={`${schoolId ? "Selected school" : "All selected Platform records"} · Times shown in UTC.${enabled && access.canPdf ? " Printable PDF is unavailable while Stream privacy is on." : ""}`}
      onExport={(format) => {
        const correlationId = crypto.randomUUID();
        const endDate = Math.min(args.endDate ?? Date.now(), Date.now());
        const journalSchoolId = schoolId ?? events.results[0]?.schoolId;
        if (!journalSchoolId)
          return Promise.reject(
            new Error(
              "Select a specific school from the filter above to export this audit journal.",
            ),
          );
        return exportAudit({
          format,
          label: "Platform audit history — Platform actions only",
          fetchPage: (cursor) =>
            client.query(audit.queryAuditPage, {
              ...args,
              endDate,
              exportFormat: format,
              paginationOpts: { cursor, numItems: 100 },
            }),
          record: (stage, rowCount) =>
            journal({
              scope,
              format,
              stage,
              correlationId,
              rowCount,
              journalSchoolId,
            }),
        });
      }}
    />
  );
}
