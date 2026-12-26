"use client";

import { useState } from "react";
import type { Id } from "@school/convex/_generated/dataModel";
import { getBranchScopedWorkspaceAccess, hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspaceTabStrip, workspaceContentClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { ScopeManager } from "./ScopeManager";
import { DepartmentProgress } from "./DepartmentProgress";

const tabs = [
  { value: "department", label: "Departments" },
  { value: "class_section", label: "Class sections" },
  { value: "progress", label: "My department progress" },
] as const;

export default function AcademicLeadershipPage() {
  const { workspaceAccess } = useAuth();
  const { activeBranchId: schoolId } = useActiveBranch();
  const decision = getBranchScopedWorkspaceAccess("admin", "/academic/leadership", workspaceAccess);
  if (decision.state === "loading" || (decision.state === "allowed" && !schoolId)) {
    return <p role="status" className="py-4 text-sm text-ui-fg-muted">Checking access…</p>;
  }
  if (decision.state !== "allowed" || workspaceAccess?.state !== "ready" || !schoolId) {
    return <p role="alert" className="py-4 text-sm text-status-error-fg">You don&apos;t have access to academic leadership in this branch.</p>;
  }
  const canManage = workspaceAccess.compatibility.permissionManaged === true || workspaceAccess.membership?.isProprietor === true;
  return <LeadershipWorkspace key={schoolId} schoolId={schoolId} branchName={workspaceAccess.branch.name}
    canManageDepartments={canManage && hasEffectiveCapability(workspaceAccess, "academic.subjects.manage")}
    canManageSections={canManage && hasEffectiveCapability(workspaceAccess, "academic.classes.manage")}
    canGrantReports={hasEffectiveCapability(workspaceAccess, "academic.report_cards.publish_final")} />;
}

function LeadershipWorkspace({ schoolId, branchName, canManageDepartments, canManageSections, canGrantReports }: {
  schoolId: Id<"schools">; branchName: string; canManageDepartments: boolean; canManageSections: boolean; canGrantReports: boolean;
}) {
  const visibleTabs = tabs.filter(({ value }) => value === "progress" || (value === "department" ? canManageDepartments : canManageSections));
  const [selected, setSelected] = useState<(typeof tabs)[number]["value"]>(visibleTabs[0].value);
  const tab = visibleTabs.some(({ value }) => value === selected) ? selected : visibleTabs[0].value;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Academics / Leadership" title="Academic leadership" description={branchName} />
    <WorkspaceTabStrip id="leadership" label="Academic leadership" tabs={visibleTabs} active={tab} onSelect={setSelected} fill />
    <div key={tab} id={`leadership-${tab}-panel`} role="tabpanel" aria-labelledby={`leadership-${tab}`}>
      {tab === "progress" ? <DepartmentProgress schoolId={schoolId} /> : <ScopeManager kind={tab} schoolId={schoolId} canGrantReports={canGrantReports} />}
    </div>
  </div>;
}
