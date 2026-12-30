"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { usePaginatedQuery, useQueries, type RequestForQueries } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { formatBranchName } from "@school/shared";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import AddBranchSheet from "./AddBranchSheet";
import CreateGroupForm from "./CreateGroupForm";
import GroupBranchAccess from "./GroupBranchAccess";
import UnlinkBranchSheet from "./UnlinkBranchSheet";
import { GroupError, RecordStatus, groupDangerClass, groupEyebrow, groups, type Campus, type GroupOverview } from "./group-ui";

type View = { kind: "directory" } | { kind: "create" } | { kind: "group"; groupId: Id<"schoolGroups"> };
const tableClass = "w-full text-left text-sm max-sm:block";
const headClass = "bg-ui-surface-subtle text-xs font-semibold text-ui-fg-muted max-sm:sr-only [&_th]:px-3 [&_th]:py-2.5";
const bodyClass = "divide-y divide-ui-border max-sm:block sm:border-t sm:border-ui-border";
const rowClass = "max-sm:grid max-sm:gap-1.5 max-sm:p-3 sm:[&_td]:px-3 sm:[&_td]:py-2.5";
const backClass = "w-fit text-sm font-semibold text-ui-accent-fg underline underline-offset-4";

export default function GroupsPage() {
  const auth = useAuth();
  if (!isConvexConfigured()) return <p className="p-8 text-center text-ui-fg-muted">School group management requires a configured backend.</p>;
  if (auth.isLoading) return <p role="status" className="p-8 text-center text-ui-fg-muted">Loading group workspace…</p>;
  if (!auth.isPlatformAdmin) {
    return (
      <div className="space-y-2 p-8 text-center">
        <h1 className="text-xl font-bold">Permission denied</h1>
        <p className="text-sm text-ui-fg-muted">Super Admin platform authority is required to manage school groups.</p>
        <Link href="/schools" className={backClass}>Return to Schools</Link>
      </div>
    );
  }
  return <GroupWorkbench />;
}

function GroupWorkbench() {
  const { isRedacted } = useStreamPrivacy();
  const directory = usePaginatedQuery(groups.listGroups, {}, { initialNumItems: 25 });
  const [view, setView] = useState<View>({ kind: "directory" });
  const goBack = () => setView({ kind: "directory" });
  const openGroup = (groupId: Id<"schoolGroups">) => setView({ kind: "group", groupId });

  return (
    <div className={workspaceContentClass}>
      {view.kind === "directory" ? (
        <>
          <PageHeader tone="first-bell" eyebrow={groupEyebrow} title="School groups" description="Manage campuses that share a proprietor and group settings." className="sm:items-end"
            actions={<button type="button" className={workspacePrimaryClass} onClick={() => setView({ kind: "create" })}>Create group</button>} />
          <WorkspacePanel title="Group directory" description="Open a group to review its campuses and branch access.">
            <div className="space-y-3 p-3 sm:p-4">
              {directory.results.length > 0 ? (
                <div className="overflow-hidden rounded-lg border border-ui-border">
                  <table className={tableClass} aria-label="Group directory" role="table">
                    <thead className={headClass} role="rowgroup">
                      <tr role="row"><th scope="col" role="columnheader">Group</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader">Actions</th></tr>
                    </thead>
                    <tbody className={bodyClass} role="rowgroup">
                      {directory.results.map((group) => (
                        <tr key={group._id} className={rowClass} role="row">
                          <td role="cell">
                            <p className="font-semibold"><PlatformRedactable id={`${group._id}:group-list`} kind="name" value={group.name} /></p>
                            <p className="break-all text-xs text-ui-fg-muted">{group.status === "archived" ? "No active group campuses" : <PlatformRedactable id={`${group._id}:group-list-slug`} kind="name" value={group.slug} />}</p>
                          </td>
                          <td role="cell"><RecordStatus status={group.status} /></td>
                          <td role="cell">
                            {group.status === "active" && <button type="button" aria-label={isRedacted(`name:${group._id}:group-list`, group.name) ? undefined : `Open group: ${group.name}`} className={workspaceControlClass} onClick={() => openGroup(group._id)}>Open group</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p role="status" className="text-sm text-ui-fg-muted">{directory.isLoading ? "Loading school groups…" : "No school groups yet."}</p>
              )}
              {directory.status === "CanLoadMore" && <button type="button" className={workspaceControlClass} onClick={() => directory.loadMore(25)}>Load more groups</button>}
              {directory.status === "LoadingMore" && <p role="status" className="text-sm text-ui-fg-muted">Loading more groups…</p>}
            </div>
          </WorkspacePanel>
        </>
      ) : view.kind === "create" ? (
        <CreateGroupForm onCancel={goBack} onCreated={openGroup} />
      ) : (
        <>
          <button type="button" className={backClass} onClick={goBack}>← School groups</button>
          <GroupWorkspace key={view.groupId} groupId={view.groupId} onArchived={goBack} />
        </>
      )}
    </div>
  );
}

function GroupWorkspace({ groupId, onArchived }: { groupId: Id<"schoolGroups">; onArchived: () => void }) {
  const [section, setSection] = useState<"campuses" | "access">("campuses");
  const [adding, setAdding] = useState(false);
  const [unlinking, setUnlinking] = useState<{ campus: Campus; overview: GroupOverview }>();
  // An archive can invalidate the reactive overview before the unlink receipt is delivered.
  // Keep the review and its retry state mounted against the original campus snapshot.
  const overviewPaused = Boolean(unlinking);
  const requests = useMemo(
    (): RequestForQueries => overviewPaused ? {} : { overview: { query: groups.getGroupOverview, args: { groupId } } },
    [groupId, overviewPaused],
  );
  const { overview: liveOverview }: { overview?: GroupOverview | Error } = useQueries(requests);
  const overview = unlinking?.overview ?? liveOverview;
  if (overview instanceof Error) return <GroupError message={getErrorMessage(overview)} />;
  if (!overview) return <p role="status" className="text-sm text-ui-fg-muted">Loading group campuses…</p>;

  const { group, branches, proprietor } = overview;
  return (
    <>
      <PageHeader tone="first-bell" eyebrow={groupEyebrow} title={<PlatformRedactable id={`${group._id}:group-details`} kind="name" value={group.name} />}
        description={<>Group proprietor: {proprietor?.name ? <PlatformRedactable id={`${group._id}:group-proprietor`} kind="name" value={proprietor.name} /> : "Unavailable"}</>} className="sm:items-end"
        actions={<button type="button" className={workspacePrimaryClass} onClick={() => setAdding(true)}>Add branch</button>} />
      <div role="group" aria-label="Group workspace" className="flex border-b border-ui-border">
        {(["campuses", "access"] as const).map((item) => (
          <button key={item} type="button" aria-pressed={section === item} onClick={() => setSection(item)}
            className={`min-h-11 border-b-2 px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg ${section === item ? "border-ui-accent-fg text-ui-fg" : "border-transparent text-ui-fg-muted hover:text-ui-fg"}`}>
            {item === "campuses" ? "Campuses" : "Branch access"}
          </button>
        ))}
      </div>
      {section === "campuses" ? (
        <WorkspacePanel title="Campuses" description="Headquarters can only be unlinked after every other branch has been unlinked.">
          <div className="p-3 sm:p-4">
            <div className="overflow-hidden rounded-lg border border-ui-border">
              <table className={tableClass} aria-label="Campuses" role="table">
                <thead className={headClass} role="rowgroup"><tr role="row">
                  <th scope="col" role="columnheader">Campus</th><th scope="col" role="columnheader">Group role</th><th scope="col" role="columnheader">School status</th><th scope="col" role="columnheader">Actions</th>
                </tr></thead>
                <tbody className={bodyClass} role="rowgroup">
                  {[...branches].sort((a, b) => Number(b.isHeadquarters) - Number(a.isHeadquarters)).map((campus) => (
                    <tr key={campus.schoolId} className={rowClass} role="row">
                      <td role="cell">
                        <p className="font-semibold"><PlatformRedactable id={`${campus.schoolId}:group-campus`} kind="name" value={campus.branchLabel?.trim() || formatBranchName(campus, branches)} /></p>
                        <p className="break-all text-xs text-ui-fg-muted"><PlatformRedactable id={`${campus.schoolId}:group-campus-slug`} kind="name" value={campus.slug} /></p>
                      </td>
                      <td role="cell"><StatusBadge label={campus.isHeadquarters ? "Headquarters" : "Branch"} tone={campus.isHeadquarters ? "info" : "neutral"} /></td>
                      <td role="cell"><RecordStatus status={campus.status} /></td>
                      <td role="cell">
                        <button type="button" className={groupDangerClass} disabled={!campus.slug} onClick={() => setUnlinking({ campus, overview })}>
                          {campus.isHeadquarters ? (branches.length === 1 ? "Unlink & archive group" : "Unlink HQ") : "Unlink branch"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {branches.length === 0 && <p className="p-3 text-sm text-ui-fg-muted">No linked campuses.</p>}
            </div>
          </div>
        </WorkspacePanel>
      ) : (
        <GroupBranchAccess groupId={groupId} groupSlug={group.slug} branches={branches.filter((campus) => campus.status === "active")} />
      )}
      {adding && <AddBranchSheet overview={overview} onClose={() => setAdding(false)} />}
      {unlinking && <UnlinkBranchSheet campus={unlinking.campus} overview={unlinking.overview} onClose={() => setUnlinking(undefined)}
        onUnlinked={(archived) => {
          setUnlinking(undefined);
          if (archived) onArchived();
          appToast.success(archived ? "Headquarters unlinked and group archived." : "Branch unlinked. The school is now standalone.");
        }} />}
    </>
  );
}
