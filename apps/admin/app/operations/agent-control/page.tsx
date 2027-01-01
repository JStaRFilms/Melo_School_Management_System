"use client";

import { ADMIN_AGENT_CONTROL_PATH, getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, workspaceContentClass } from "@school/ui";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { AgentControlWorkspace } from "./AgentControlWorkspace";

export default function AgentControlPage() {
  const { workspaceAccess } = useAuth();
  const access = getAdminWorkspaceAccess(ADMIN_AGENT_CONTROL_PATH, workspaceAccess);
  return <div className={workspaceContentClass}>
    {access.state === "loading" ? <p role="status">Checking access to Agent Control…</p>
      : access.state !== "allowed" || workspaceAccess?.state !== "ready"
        ? <PageHeader tone="first-bell" title="Agent Control unavailable" description={access.state === "allowed" ? undefined : access.message} />
        : <AgentControlWorkspace
          key={`${workspaceAccess.branch.schoolId}:${workspaceAccess.membership?.membershipId}:${workspaceAccess.authSessionId}`}
          scope={{ schoolId: workspaceAccess.branch.schoolId as Id<"schools"> }} schoolName={workspaceAccess.branch.name}
        />}
  </div>;
}
