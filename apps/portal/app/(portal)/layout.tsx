"use client";

import { Suspense, useEffect, type ReactNode } from "react";
import { useThemePreference } from "@school/ui";
import { useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  AuthoritativeForbiddenView,
  MeloLoader,
  SchoolSuspendedLockScreen,
  getWorkspaceModuleDenial,
} from "@school/shared";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";
import { PortalWorkspaceShell } from "../components/PortalWorkspaceShell";

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<MeloLoader fullScreen message="Preparing your portal…" />}>
      <PortalLayoutContent>{children}</PortalLayoutContent>
    </Suspense>
  );
}

function PortalLayoutContent({ children }: { children: ReactNode }) {
  const { signOut, isAuthenticated, isLoading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedStudentId = searchParams.get("studentId");
  const canAccessPortal = useQuery(api.functions.portal.canAccessPortal,
    isConvexConfigured() && isAuthenticated ? {} : "skip");
  const shellContext = useQuery(api.functions.portal.getPortalShellContext,
    isConvexConfigured() && isAuthenticated && canAccessPortal === true
      ? { studentId: selectedStudentId ? selectedStudentId as Id<"students"> : null }
      : "skip");
  const schoolBranding = useQuery(api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    isConvexConfigured() && isAuthenticated && shellContext ? { schoolId: shellContext.schoolId } : "skip");

  const accessDenied = isConvexConfigured() && !isLoading && isAuthenticated && canAccessPortal === false;
  const showLoader = isConvexConfigured() && !accessDenied && (
    isLoading || !isAuthenticated || canAccessPortal !== true || shellContext === undefined || schoolBranding === undefined
  );
  const theme = useThemePreference(showLoader || !isConvexConfigured() || (
    isAuthenticated && canAccessPortal === true && shellContext !== undefined && schoolBranding !== undefined && schoolBranding?.status !== "suspended"
  ));

  useEffect(() => {
    if (!isConvexConfigured() || isLoading) {
      return;
    }

    if (!isAuthenticated) {
      router.replace(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
      return;
    }
  }, [isAuthenticated, isLoading, pathname, router]);

  const handleSignOut = async () => {
    await signOut();
    window.location.href = "/sign-in";
  };

  if (accessDenied) {
    return <AuthoritativeForbiddenView moduleTitle="Family portal" message="This account is not linked to an accessible student or family. Staff branch membership does not grant family portal access." returnLabel="Sign out / use another account" onReturnToDashboard={() => void handleSignOut()} />;
  }

  if (showLoader) return <MeloLoader fullScreen message="Preparing your portal…" />;

  if (schoolBranding?.status === "suspended") {
    return (
      <SchoolSuspendedLockScreen
        school={schoolBranding}
        onSignOut={handleSignOut}
      />
    );
  }

  const moduleDenial = getWorkspaceModuleDenial(
    "portal",
    pathname,
    schoolBranding?.features,
  );

  return (
    <PortalWorkspaceShell
      pathname={pathname}
      locationKey={`${pathname}?${searchParams}`}
      shellContext={shellContext}
      schoolBranding={schoolBranding ?? null}
      theme={theme}
      onSignOut={handleSignOut}
    >
      {moduleDenial?.state === "module_disabled" ? (
        <AuthoritativeForbiddenView
          moduleTitle="This module"
          state="module_disabled"
          message={moduleDenial.message}
          onReturnToDashboard={() => router.push("/")}
        />
      ) : (
        children
      )}
    </PortalWorkspaceShell>
  );
}
