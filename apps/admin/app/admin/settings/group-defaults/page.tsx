"use client";

import { PageHeader, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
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
      {!memberships ? <p role="status">Loading branches…</p> : !selected ? (
        <p className="text-sm text-ui-fg-muted">You need an active membership at a branch in a school group to manage its defaults.</p>
      ) : (
        <GroupDomainDefaults
          groupId={selected.groupId}
          branches={[selected]}
          branchOnly
          branchSchoolId={selected.schoolId}
          branchPicker={(
            <label className="grid gap-1 text-sm font-semibold">
              Branch
              <select
                className={workspaceInputClass}
                value={selected.schoolId}
                onChange={(event) => setSchoolId(linked.find((item) => item.schoolId === event.target.value)?.schoolId)}
              >
                {linked.map((membership) => (
                  <option key={membership.schoolId} value={membership.schoolId}>
                    {formatBranchName(membership, linked)} · {membership.groupName}
                  </option>
                ))}
              </select>
            </label>
          )}
        />
      )}
    </main>
  );
}
