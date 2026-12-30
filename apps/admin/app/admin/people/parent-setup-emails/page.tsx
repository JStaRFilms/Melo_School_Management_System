"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, workspaceContentClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import { ParentSetupEmails } from "./ParentSetupEmails";

const PATH = "/admin/people/parent-setup-emails";

export default function ParentSetupEmailsPage() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const features = useAdminFeatures();
  const ready = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const allowed = ready && getAdminWorkspaceAccess(PATH, ready, Boolean(selectedSchoolId)).state === "allowed";

  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="People / Family Portal" title="Parent setup emails"
      description="Invite linked guardians who don’t have a portal login" />
    {!ready || !features ? <p role="status" className="text-sm text-ui-fg-muted">Checking access…</p>
      : !allowed ? <p className="text-sm">You need permission to manage enrollment and message parents to send setup emails.</p>
      : !features.familyPortal ? <p className="text-sm">Family Portal is not enabled for this school. Contact your platform manager to request access.</p>
      : <ParentSetupEmails key={`${ready.authSessionId}:${ready.branch.schoolId}`} schoolId={ready.branch.schoolId as Id<"schools">} />}
  </div>;
}
