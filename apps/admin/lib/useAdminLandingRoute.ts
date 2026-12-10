import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { findAdminWorkspacePage, resolvePostSignInRoute } from "@school/shared";
import { useAuth } from "@/AuthProvider";

function isShippedAdminRoute(route?: string | null): boolean {
  if (!route || !route.startsWith("/") || route.startsWith("//")) return false;
  const rawPath = route.split(/[?#]/, 1)[0];
  let normalizedPath = rawPath;
  try {
    normalizedPath = decodeURI(rawPath).replace(/\/$/, "") || "/";
  } catch {
    normalizedPath = rawPath.replace(/\/$/, "") || "/";
  }
  return findAdminWorkspacePage(normalizedPath)?.workspace === "admin";
}

export function useAdminLandingRoute(callbackUrl?: string | null, expectedSessionId?: string | null) {
  const auth = useAuth();
  const { workspaceAccess, selectedSchoolId } = auth;
  const branchScopedOnly = Boolean(selectedSchoolId);
  // Defer standalone /gate and /ops redirects in apps/admin until those pages ship.
  const options = {
    callbackUrl: isShippedAdminRoute(callbackUrl) ? callbackUrl : null,
    branchScopedOnly,
  };
  const sessionMatches = expectedSessionId === undefined ||
    (expectedSessionId !== null && expectedSessionId === auth.authSessionId &&
      expectedSessionId === workspaceAccess?.authSessionId);
  const candidate = sessionMatches && auth.isAuthenticated && !auth.isLoading
    ? resolvePostSignInRoute(workspaceAccess, options)
    : null;
  const shippedCandidate = isShippedAdminRoute(candidate) ? candidate : null;
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId : undefined;
  const needsFeatures = Boolean(shippedCandidate && schoolId);
  const branding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    needsFeatures ? { schoolId: schoolId as Id<"schools"> } : "skip",
  );
  const isLoading = auth.isLoading || Boolean(needsFeatures && branding === undefined);
  const rawDestination = needsFeatures
    ? branding?.status === "active" && branding.schoolId === schoolId
      ? resolvePostSignInRoute(workspaceAccess, { ...options, features: branding.features ?? null })
      : null
    : shippedCandidate;
  const destination = isShippedAdminRoute(rawDestination) ? rawDestination : null;
  return { ...auth, isLoading, destination };
}
