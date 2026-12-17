"use client";

import Link from "next/link";
import { PageHeader, StatusBadge, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import GroupBranding from "./GroupBranding";
import GroupDomainDefaults from "./GroupDomainDefaults";
import OperationalOverview from "./OperationalOverview";
import GroupBranchAccess from "./GroupBranchAccess";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { formatBranchName, getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { useDepartureGuard } from "@school/shared/drafts";

export default function GroupPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <GroupPageContent key={schoolId} schoolId={schoolId} /> : null;
}

function GroupPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const { selectSchool, workspaceAccess } = useAuth();
  const { requestDeparture } = useDepartureGuard();
  const router = useRouter();

  const isProprietor =
    workspaceAccess?.state === "ready" &&
    workspaceAccess.membership?.isProprietor === true;
  const groups = usePaginatedQuery(
    api.functions.academic.groups.listGroups,
    { schoolId },
    { initialNumItems: 25 },
  );
  const [selectedGroupId, setGroupId] = useState<Id<"schoolGroups">>();
  const onlyGroup = groups.results.length === 1 ? groups.results[0] : undefined;
  const groupId = groups.results.find(group => group._id === selectedGroupId && group.status === "active")?._id
    ?? (onlyGroup?.status === "active" ? onlyGroup._id : undefined);
  const overview = useQuery(
    api.functions.academic.groups.getGroupOverview,
    groupId ? { schoolId, groupId } : "skip",
  );
  const canEditLabels = overview && workspaceAccess?.state === "ready" &&
    workspaceAccess.membership?.personId === overview.group.proprietorPersonId;
  const [editingBranchId, setEditingBranchId] = useState<Id<"schools">>();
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
        <p role="status">Loading school groups…</p>
      ) : groups.results.length === 0 ? (
        <section className="rounded-xl border border-ui-border bg-ui-surface p-6">
          <h2 className="font-semibold">No school groups to show</h2>
          <p className="mt-2 text-sm text-ui-fg-muted">If you expect to see a school group here, ask Melo support to check your access.</p>
        </section>
      ) : onlyGroup?.status === "active" ? null : (
        <label className="block max-w-xl text-sm font-medium">
          School group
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
      {groupId && !overview && <p role="status">Loading linked branches…</p>}
      {overview && (
        <WorkspacePanel compact title={overview.group.name} description="Linked branches">
          <div className="border-t border-ui-border px-3.5 pb-2 sm:px-5">
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ui-fg-muted">Group slug</dt>
              <dd className="break-all">{overview.group.slug}</dd>
            </div>
            <div>
              <dt className="text-ui-fg-muted">Proprietor</dt>
              <dd className="break-words">{overview.proprietor ? <>{overview.proprietor.name}<br />{overview.proprietor.email}</> : "Unavailable"}</dd>
            </div>
          </dl>
          <p className="mt-3 text-sm text-ui-fg-muted">Use the school switcher where it appears to work in another branch you have access to.</p>
          <ul className="mt-5 divide-y divide-ui-border border-t">
            {overview.branches.map((b) => (
              <li key={b.schoolId} className="py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{formatBranchName(b, overview.branches)}</h3>
                  {b.isHeadquarters && <StatusBadge label="Headquarters" tone="info" />}
                  <StatusBadge label={b.status} tone={b.status === "active" ? "success" : "neutral"} />
                </div>
                <dl className="my-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div><dt className="text-ui-fg-muted">Branch label</dt><dd className="break-words">{b.branchLabel || "Not set"}</dd></div>
                  <div><dt className="text-ui-fg-muted">Slug</dt><dd className="break-all">{b.slug || "Unavailable"}</dd></div>
                  <div><dt className="text-ui-fg-muted">Address</dt><dd className="break-words">{b.address || "Not set"}</dd></div>
                  <div><dt className="text-ui-fg-muted">Linked date</dt><dd>{new Date(b.linkedAt).toLocaleDateString()}</dd></div>
                </dl>
                {canEditLabels && b.status === "active" && (editingBranchId === b.schoolId ?
                  <BranchLabelForm contextSchoolId={schoolId} groupId={overview.group._id} schoolId={b.schoolId} label={b.branchLabel ?? ""} onClose={() => setEditingBranchId(undefined)} /> :
                  <button type="button" className={workspaceControlClass} onClick={() => setEditingBranchId(b.schoolId)}>Edit branch label</button>)}
              </li>
            ))}
          </ul>
          </div>
        </WorkspacePanel>
      )}
      {overview && groupId && isProprietor && (
        <>
          <GroupBranchAccess
            key={`access:${groupId}`}
            contextSchoolId={schoolId}
            groupId={groupId}
            groupSlug={overview.group.slug}
            branches={overview.branches}
          />
          <GroupBranding
            key={`branding:${groupId}`}
            contextSchoolId={schoolId}
            groupId={groupId}
            branches={overview.branches}
          />
          <GroupDomainDefaults
            key={`domains:${groupId}`}
            contextSchoolId={schoolId}
            groupId={groupId}
            branches={overview.branches}
          />
          <OperationalOverview
            key={`operations:${groupId}`}
            contextSchoolId={schoolId}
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

function BranchLabelForm({ contextSchoolId, groupId, schoolId, label, onClose }: {
  contextSchoolId: Id<"schools">;
  groupId: Id<"schoolGroups">; schoolId: Id<"schools">; label: string; onClose: () => void;
}) {
  const save = useMutation(api.functions.academic.groups.updateBranchLabel);
  const [value, setValue] = useState(label);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <form className="max-w-sm space-y-2" onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await save({ contextSchoolId, groupId, schoolId, branchLabel: value });
      appToast.success("Branch label saved");
      onClose();
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "Couldn’t save the branch label. Try again."));
    } finally { setPending(false); }
  }}>
    <label className="block text-sm font-semibold">Branch label (optional)
      <input className={workspaceInputClass} value={value} onChange={event => setValue(event.target.value)} maxLength={60} disabled={pending} />
    </label>
    <p className="text-xs text-ui-fg-muted">Leave blank to remove the label. The school name on report cards stays the same.</p>
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
    <div className="flex gap-2">
      <button type="submit" className={workspacePrimaryClass} disabled={pending || value.trim() === label}>{pending ? "Saving…" : "Save label"}</button>
      <button type="button" className={workspaceControlClass} disabled={pending} onClick={onClose}>Cancel</button>
    </div>
  </form>;
}
