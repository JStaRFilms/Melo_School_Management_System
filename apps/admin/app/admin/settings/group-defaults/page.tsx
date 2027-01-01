"use client";

import { PageHeader, workspaceContentClass, workspaceControlClass } from "@school/ui";
import Link from "next/link";
import { useAuth } from "@/AuthProvider";
import { useQuery } from "convex/react";
import { api } from "../../../../../../packages/convex/_generated/api";
import GroupDomainDefaults from "../../group/GroupDomainDefaults";
import { SettingsNavigationTabs } from "../components/SettingsNavigationTabs";

export default function BranchGroupDefaultsPage() {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : undefined;
  const memberships = useQuery(api.functions.academic.groups.listUserBranches, schoolId ? {} : "skip");
  const selected = memberships?.find(membership => membership.schoolId === schoolId);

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
      {!memberships ? <p role="status">Loading branches…</p> : !selected?.groupId ? (
        <p className="text-sm text-ui-fg-muted">You need an active membership at a branch in a school group to manage its defaults.</p>
      ) : (
        <GroupDomainDefaults
          key={selected.schoolId}
          groupId={selected.groupId}
          branches={[selected]}
          branchOnly
          branchSchoolId={selected.schoolId}
        />
      )}
    </main>
  );
}
