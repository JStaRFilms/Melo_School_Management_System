import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, resolvePostSignInRoute } from "@school/shared";
import { useAuth } from "@/AuthProvider";

export function useAdminLandingRoute(callbackUrl?: string | null, expectedSessionId?: string | null) {
  const auth = useAuth();
  const { workspaceAccess, selectedSchoolId } = auth;
  const branchScopedOnly = Boolean(selectedSchoolId);
  const options = { callbackUrl, branchScopedOnly };
  const sessionMatches = expectedSessionId === undefined ||
    (expectedSessionId !== null && expectedSessionId === auth.authSessionId &&
      expectedSessionId === workspaceAccess?.authSessionId);
  const candidate = sessionMatches && auth.isAuthenticated && !auth.isLoading
    ? resolvePostSignInRoute(workspaceAccess, options)
    : null;
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : undefined;
  const adminCandidate = candidate && getAdminWorkspaceAccess(
    candidate.split(/[?#]/, 1)[0], workspaceAccess, branchScopedOnly,
  ).state === "allowed";
  const branding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    adminCandidate && schoolId ? { schoolId: schoolId as Id<"schools"> } : "skip",
  );
  const isLoading = auth.isLoading || Boolean(adminCandidate && branding === undefined);
  const destination = adminCandidate
    ? branding?.status === "active" && branding.schoolId === schoolId
      ? resolvePostSignInRoute(workspaceAccess, { ...options, features: branding.features ?? null })
      : null
    : candidate;
  return { ...auth, isLoading, destination };
}
