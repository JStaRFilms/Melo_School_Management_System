"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { ChevronDown } from "lucide-react";
import { hasEffectiveCapability } from "@school/shared";
import { useDepartureGuard } from "@school/shared/drafts";
import { PageHeader, WorkspaceDialog, WorkspacePanel, WorkspaceTabStrip, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import type { Id } from "@school/convex/_generated/dataModel";
import { rbac, type Member } from "./permission-workspace";
import { StaffPicker } from "./StaffPicker";
import { MemberEditor } from "./MemberEditor";
import { RoleTemplates } from "./RoleTemplates";

const tabs = [{ value: "staff", label: "Staff access" }, { value: "roles", label: "Role templates" }] as const;

export default function PermissionsPage() {
  const { workspaceAccess } = useAuth();
  const branch = workspaceAccess?.state === "ready" ? workspaceAccess.branch : undefined;
  // The ready access summary contains the server-validated ID of the active school.
  const schoolId = branch?.schoolId as Id<"schools"> | undefined;
  const allowed = workspaceAccess?.state === "ready" ? hasEffectiveCapability(workspaceAccess, "staff.permissions.manage") : undefined;
  const linkClass = "inline-flex min-h-11 items-center rounded-sm font-bold text-ui-accent-fg hover:underline focus-visible:outline focus-visible:outline-ui-accent-fg";

  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Operations / Staff permissions" title="Staff permissions" description={branch?.name}
      className="sm:items-end" actions={<nav aria-label="Related pages" className="flex flex-wrap gap-x-3 text-xs">
        {hasEffectiveCapability(workspaceAccess, "staff.list.view") && <Link href="/admin" className={linkClass}>Admin users</Link>}
        {hasEffectiveCapability(workspaceAccess, "audit.group.view") && <Link href="/admin/group" className={linkClass}>School group</Link>}
        {(hasEffectiveCapability(workspaceAccess, "audit.branch.view") || hasEffectiveCapability(workspaceAccess, "audit.view")) && <Link href="/admin/audit" className={linkClass}>Audit log</Link>}
      </nav>} />
    {allowed === undefined ? <p role="status">Checking access to staff permissions…</p> : !allowed ? (
      <div role="alert"><WorkspacePanel title="Permission denied" compact>
        <p className="px-4 pb-4 text-sm text-ui-fg-muted">Ask the proprietor if you need to manage staff access. An admin job title doesn’t give you this access.</p>
      </WorkspacePanel></div>
    ) : schoolId && <Suspense fallback={<p role="status">Loading staff permissions…</p>}>
      <PermissionWorkspaceLink schoolId={schoolId} branchName={branch?.name || "This branch"} />
    </Suspense>}
  </div>;
}

function PermissionWorkspaceLink({ schoolId, branchName }: { schoolId: Id<"schools">; branchName: string }) {
  const requestedId = useSearchParams().get("membershipId");
  return <PermissionWorkspace key={`${schoolId}:${requestedId ?? ""}`} schoolId={schoolId} branchName={branchName} requestedId={requestedId} />;
}

function PermissionWorkspace({ schoolId, branchName, requestedId }: { schoolId: Id<"schools">; branchName: string; requestedId: string | null }) {
  const workspace = useQuery(rbac.getPermissionWorkspace, { schoolId });
  const [selection, setSelection] = useState(requestedId);
  const [tab, setTab] = useState<"staff" | "roles">("staff");
  const [pickerOpen, setPickerOpen] = useState(false);
  const { requestDeparture } = useDepartureGuard();
  const member = workspace?.members.find(entry => entry.membershipId === selection);
  const config = useQuery(rbac.getMemberPermissionConfiguration, tab === "staff" && member ? { schoolId, membershipId: member.membershipId } : "skip");
  if (!workspace) return <p role="status">Loading staff and role templates…</p>;

  async function pick(entry: Member) {
    if (entry.membershipId !== selection && !(await requestDeparture({ kind: "close" }))) return;
    setSelection(entry.membershipId);
    setPickerOpen(false);
  }
  const pickerProps = { members: workspace.members, selection, onSelect: pick };
  const chooseStaff = <button type="button" className={`${workspaceControlClass} shrink-0 justify-between lg:hidden`} aria-haspopup="dialog" onClick={() => setPickerOpen(true)}>
    Choose staff <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
  </button>;

  return <>
    <div className="border-b border-ui-border">
      <WorkspaceTabStrip id="permissions" label="Staff permission sections" tabs={tabs} active={tab} onSelect={async next => {
        if (next !== tab && await requestDeparture({ kind: "close" })) setTab(next);
      }} />
    </div>
    {tab === "staff" ? <div role="tabpanel" id="permissions-staff-panel" aria-labelledby="permissions-staff"
      className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,296px)_minmax(0,1fr)]">
      <div className="hidden lg:block">
        <WorkspacePanel title="Staff in this branch" compact><StaffPicker {...pickerProps} /></WorkspacePanel>
      </div>
      {(!member || !config) && chooseStaff}
      {pickerOpen && <WorkspaceDialog title="Choose staff" description={branchName} placement="right" scrollBody onClose={() => setPickerOpen(false)}>
        <StaffPicker {...pickerProps} />
      </WorkspaceDialog>}
      {member ? config ? <MemberEditor key={member.membershipId} schoolId={schoolId} branchName={branchName} member={member} workspace={workspace} initial={config} chooseStaff={chooseStaff} /> :
        <p role="status" className="text-sm text-ui-fg-muted">Loading staff access…</p> :
        <p role="status" className="rounded-xl border border-ui-border bg-ui-surface p-4 text-sm text-ui-fg-muted">
          {selection ? "That staff member isn’t available in this branch." : "Choose a staff member to see what they can access."}
        </p>}
    </div> : <div role="tabpanel" id="permissions-roles-panel" aria-labelledby="permissions-roles">
      <RoleTemplates schoolId={schoolId} branchName={branchName} workspace={workspace} />
    </div>}
  </>;
}
