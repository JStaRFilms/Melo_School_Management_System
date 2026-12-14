"use client";

import { redirect } from "next/navigation";
import { useAuth } from "@/lib/AuthProvider";
import { isConvexConfigured } from "@/lib/convex-runtime";
import { StaffWorkspace } from "@/lib/StaffWorkspace";
import { MeloLoader } from "@school/shared";
import { PageHeader, useThemePreference } from "@school/ui";

export default function HomePage() {
  const { isAuthenticated, isLoading, session, workspaceAccess } = useAuth();

  useThemePreference(isLoading);
  if (isLoading) return <MeloLoader fullScreen message="Preparing your teacher workspace…" />;

  if (!isConvexConfigured) {
    redirect("/planning");
  }

  if (!isAuthenticated) {
    redirect("/sign-in");
  }

  const userName = session?.user?.name?.trim() || "Teacher";
  const schoolName = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.name
    : "your school";

  return (
    <StaffWorkspace>
      <PageHeader tone="first-bell" eyebrow="Teacher home" title={userName} description={schoolName} className="mx-auto max-w-4xl" />
    </StaffWorkspace>
  );
}
