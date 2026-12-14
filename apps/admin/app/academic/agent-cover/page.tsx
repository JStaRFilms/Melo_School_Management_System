"use client";

import { ADMIN_AGENT_COVER_PATH, getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, workspaceContentClass } from "@school/ui";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { AgentCoverWorkspace } from "./AgentCoverWorkspace";

export default function AgentCoverPage() {
  const { workspaceAccess } = useAuth();
  const access = getAdminWorkspaceAccess(ADMIN_AGENT_COVER_PATH, workspaceAccess);
  return <main className={workspaceContentClass}>
    {access.state === "loading" ? <p role="status">Checking cover assistant access…</p>
      : access.state !== "allowed" || workspaceAccess?.state !== "ready"
        ? <PageHeader tone="first-bell" title="Cover assistant unavailable" description={access.state === "allowed" ? undefined : access.message} />
        : <AgentCoverWorkspace key={workspaceAccess.branch.schoolId} scope={{ schoolId: workspaceAccess.branch.schoolId as Id<"schools"> }} />}
  </main>;
}
