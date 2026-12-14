"use client";

import styles from "../operations-legacy-colors.module.css";
import Link from "next/link";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import GroupBranding from "./GroupBranding";
import GroupDomainDefaults from "./GroupDomainDefaults";
import OperationalOverview from "./OperationalOverview";
import GroupBranchAccess from "./GroupBranchAccess";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { hasEffectiveCapability } from "@school/shared";
import { useDepartureGuard } from "@school/shared/drafts";

export default function GroupPage() {
  const { selectSchool, workspaceAccess } = useAuth();
  const { requestDeparture } = useDepartureGuard();
  const router = useRouter();

  const isProprietor =
    workspaceAccess?.state === "ready" &&
    workspaceAccess.membership?.isProprietor === true;
  const groups = usePaginatedQuery(
    api.functions.academic.groups.listGroups,
    {},
    { initialNumItems: 25 },
  );
  const [groupId, setGroupId] = useState<Id<"schoolGroups">>();
  const overview = useQuery(
    api.functions.academic.groups.getGroupOverview,
    groupId ? { groupId } : "skip",
  );
  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Operations / School group" title="School group" description="Review linked branches and what they share. A group link does not give staff access to another branch." />
      <nav aria-label="Related pages" className="flex flex-wrap gap-2">
        {hasEffectiveCapability(workspaceAccess, "staff.list.view") && (
          <Link href="/admin" className={workspaceControlClass}>
            Administration
          </Link>
        )}
        {hasEffectiveCapability(workspaceAccess, "staff.permissions.manage") && (
          <Link href="/admin/permissions" className={workspaceControlClass}>
            Permissions
          </Link>
        )}
        {hasEffectiveCapability(workspaceAccess, "audit.branch.view") && (
          <Link href="/admin/audit" className={workspaceControlClass}>
            Audit
          </Link>
        )}
      </nav>
      {groups.status === "LoadingFirstPage" ? (
        <p role="status">Loading accessible groups…</p>
      ) : groups.results.length === 0 ? (
        <section className="rounded-xl border border-ui-border bg-ui-surface p-6">
          <h2 className="font-semibold">No accessible groups</h2>
          <p className="mt-2 text-sm text-ui-fg-muted">
            A canonical proprietor link or delegated group-audit capability is
            required. Ask Platform support to review access; job titles do not
            establish authority.
          </p>
        </section>
      ) : (
        <label className="block max-w-xl text-sm font-medium">
          Accessible group
          <select
            className={`${workspaceInputClass} mt-2`}
            value={groupId ?? ""}
            onChange={(e) =>
              setGroupId(
                groups.results.find((g) => g._id === e.target.value)?._id,
              )
            }
          >
            <option value="">Select a group</option>
            {groups.results.map((g) => (
              <option
                key={g._id}
                value={g._id}
                disabled={g.status !== "active"}
              >
                {g.name} · {g.status}
              </option>
            ))}
          </select>
        </label>
      )}
      {groups.status === "CanLoadMore" && (
        <button className="underline" onClick={() => groups.loadMore(25)}>
          Load more groups
        </button>
      )}
      {groupId && !overview && <p role="status">Loading branch metadata…</p>}
      {overview && (
        <WorkspacePanel compact title={overview.group.name} description="Linked branches">
          <div className="border-t border-ui-border px-3.5 pb-2 sm:px-5">
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ui-fg-muted">Group identifier</dt>
              <dd className="break-all">{overview.group._id}</dd>
            </div>
            <div>
              <dt className="text-ui-fg-muted">Canonical proprietor</dt>
              <dd className="break-all">{overview.group.proprietorPersonId}</dd>
            </div>
          </dl>
          <ul className="mt-5 divide-y divide-ui-border border-t">
            {overview.branches.map((b) => (
              <li key={b.schoolId} className="py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{b.name}</h3>
                  {b.isHeadquarters && <StatusBadge label="Headquarters" tone="info" />}
                  <StatusBadge label={b.status} tone={b.status === "active" ? "success" : "neutral"} />
                </div>
                <p className="mt-1 break-all text-xs text-ui-fg-muted">
                  {b.schoolId} · Linked{" "}
                  {new Date(b.linkedAt).toLocaleDateString()}
                </p>
                <p className="mt-2 text-sm text-ui-fg-muted">
                  Branch switching is available on approved scoped routes; other
                  routes remain locked to the current workspace.
                </p>
              </li>
            ))}
          </ul>
          </div>
        </WorkspacePanel>
      )}
      {overview && groupId && isProprietor && (
        <>
          <div className={styles.view}>
          <GroupBranchAccess
            key={`access:${groupId}`}
            groupId={groupId}
            groupSlug={overview.group.slug}
            branches={overview.branches}
          />
          </div>
          <GroupBranding
            key={`branding:${groupId}`}
            groupId={groupId}
            branches={overview.branches}
          />
          <GroupDomainDefaults
            key={`domains:${groupId}`}
            groupId={groupId}
            branches={overview.branches}
          />
          <OperationalOverview
            key={`operations:${groupId}`}
            groupId={groupId}
            branches={overview.branches}
            onOpenBranchAudit={async (schoolId) => {
              if (!(await requestDeparture({ kind: "branch", schoolId })))
                return;
              selectSchool(schoolId);
              router.push("/admin/audit");
            }}
          />
        </>
      )}
    </main>
  );
}
