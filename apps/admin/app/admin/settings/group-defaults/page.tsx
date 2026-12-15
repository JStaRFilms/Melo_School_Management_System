"use client";

import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass } from "@school/ui";
import Link from "next/link";
import { formatBranchName } from "@school/shared";
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import GroupDomainDefaults from "../../group/GroupDomainDefaults";
import { SettingsNavigationTabs } from "../components/SettingsNavigationTabs";

export default function BranchGroupDefaultsPage() {
  const memberships = useQuery(api.functions.academic.groups.listUserBranches, {});
  const linked = (memberships ?? []).filter(
    (membership): membership is typeof membership & { groupId: Id<"schoolGroups"> } =>
      membership.groupId !== null,
  );
  const [schoolId, setSchoolId] = useState<Id<"schools">>();
  const selected = linked.find((membership) => membership.schoolId === schoolId) ?? linked[0];

  return (
    <main className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="School settings / Group defaults" title="Group defaults"
        description="Choose which settings the branch inherits and which it manages locally."
        actions={
          <Link
            href="/admin/permissions"
            className={workspaceControlClass}
          >
            Review permissions
          </Link>
        } />
      <SettingsNavigationTabs />
      {!memberships ? <p role="status">Loading authorized branches…</p> : linked.length === 0 ? (
        <p>No active linked branch membership is available. A group link alone does not grant access.</p>
      ) : (
        <>
          <WorkspacePanel compact title="Branch inheritance">
          <label className="block max-w-xl space-y-1 border-t border-ui-border p-3.5 text-sm font-semibold">
            Branch
            <select className="mt-1 w-full rounded border border-ui-border p-2" value={selected?.schoolId ?? ""} onChange={(event) => setSchoolId(linked.find((item) => item.schoolId === event.target.value)?.schoolId)}>
              {linked.map((membership) => <option key={membership.schoolId} value={membership.schoolId}>{formatBranchName(membership, linked)} · {membership.groupName}</option>)}
            </select>
          </label>
          </WorkspacePanel>
          {selected && (
            <GroupDomainDefaults
              key={`${selected.groupId}:${selected.schoolId}`}
              groupId={selected.groupId}
              branches={[selected]}
              branchOnly
              initialSchoolId={selected.schoolId}
            />
          )}
        </>
      )}
    </main>
  );
}
