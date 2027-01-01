"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import {
  AuthoritativeForbiddenView, BranchSwitcher, MeloLoader, WorkspaceNavbar,
  findAdminWorkspacePage, getAdminWorkspaceAccess, getWorkspaceModuleDenial,
  isWorkspaceBranchScopedRoute, LEGACY_BRANCH_SWITCH_REASON,
} from "@school/shared";
import { ConnectionIndicator, ThemeToggle, useThemePreference } from "@school/ui";
import { useDepartureGuard } from "@school/shared/drafts";
import { useDraftConnection } from "@/useDraftConnection";
import { useAuth } from "@/AuthProvider";
import { authClient } from "@/auth-client";
import { isConvexConfigured } from "@/convex-runtime";
import type { Id } from "@school/convex/_generated/dataModel";
import { AdminWorkspaceFrame, getAdminHomeFocus, getAdminRoleLabel } from "./AdminWorkspaceFrame";
import styles from "./staff-workspace.module.css";

const sidebarPreferenceKey = "melo:admin-sidebar-collapsed";

export type SchoolBrandingData = FunctionReturnType<
  typeof api.functions.academic.schoolBranding.getCurrentSchoolBranding
>;

interface SchoolBrandingContextValue {
  provided: true;
  schoolBranding: SchoolBrandingData | undefined;
}

const SchoolBrandingContext = createContext<SchoolBrandingContextValue | null>(null);

export function useSchoolBranding() {
  const context = useContext(SchoolBrandingContext);
  return context ?? { provided: false as const, schoolBranding: undefined };
}

/** Selected-school context is mounted only for the audited branch-scoped route allowlist. */
export function StaffWorkspace({ children, fullBleed = false }: { children: ReactNode; fullBleed?: boolean }) {
  const {
    session, workspaceAccess, availableBranches, selectedSchoolId, selectSchool,
    clearSelectedSchool, isAuthenticated, isLoading, signOut,
  } = useAuth();
  const { requestDeparture } = useDepartureGuard();
  const pathname = usePathname();
  const router = useRouter();
  const configured = isConvexConfigured();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(sidebarPreferenceKey) === "true") setSidebarCollapsed(true);
    } catch { /* The sidebar still works for this visit. */ }
  }, []);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    // Retain the collapsed sidebar preference across browser reloads.
    try { localStorage.setItem(sidebarPreferenceKey, String(next)); } catch { /* In-memory preference is enough. */ }
  };
  const access = !isLoading && !isAuthenticated ? { state: "unauthenticated" as const } : workspaceAccess;
  const branchScopedRoute = isWorkspaceBranchScopedRoute("admin", pathname);
  const decision = getAdminWorkspaceAccess(pathname, access, Boolean(selectedSchoolId));
  const canLoad = configured && !isLoading && isAuthenticated && decision.state === "allowed";
  const activeSchoolId = access?.state === "ready" ? access.branch.schoolId as Id<"schools"> : undefined;
  const schoolBranding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    configured && decision.state === "allowed" && activeSchoolId ? { schoolId: activeSchoolId } : "skip",
  );
  const schoolBrandingContextValue = useMemo<SchoolBrandingContextValue>(
    () => ({ provided: true, schoolBranding }),
    [schoolBranding],
  );

  const hasVerifiedBranding = Boolean(schoolBranding && access?.state === "ready" && schoolBranding.schoolId === access.branch.schoolId && schoolBranding.status === "active");
  const showLoader = configured && (isLoading || decision.state === "loading" || (decision.state === "allowed" && schoolBranding === undefined));
  const { mode: themeMode, preference, onChange } = useThemePreference(showLoader || !configured || (canLoad && hasVerifiedBranding));

  useEffect(() => {
    if (configured && !isLoading && decision.state === "unauthenticated") {
      const context = new URLSearchParams();
      if (findAdminWorkspacePage(pathname)?.classContext) {
        const params = new URLSearchParams(window.location.search);
        for (const key of ["schoolId", "classId", "sessionId", "termId"]) {
          const value = params.get(key);
          if (value !== null) context.set(key, value);
        }
      }
      router.replace(`/sign-in?callbackUrl=${encodeURIComponent(context.size ? `${pathname}?${context}` : pathname)}`);
    }
  }, [configured, isLoading, decision.state, pathname, router]);

  function switchBranch(select: () => void) {
    // Record IDs, checkout references and return URLs belong to the old branch.
    const current = new URL(window.location.href);
    const releaseKind = current.searchParams.get("releaseKind");
    current.search = "";
    current.hash = "";
    if (releaseKind === "midterm_ca" || releaseKind === "full_term") current.searchParams.set("releaseKind", releaseKind);
    if (current.href !== window.location.href) window.history.replaceState(null, "", current);
    select();
    // A detail path also embeds the old school's application ID.
    if (findAdminWorkspacePage(pathname)?.id === "application-review") {
      router.replace("/admin/admissions");
    }
  }

  const handleSignOut = async () => {
    await signOut();
    window.location.assign("/sign-in");
  };

  if (showLoader) return <MeloLoader fullScreen message="Checking workspace access…" />;
  if (configured && decision.state !== "allowed" && decision.state !== "loading") {
    const canReturnToDefault = Boolean(selectedSchoolId);
    return <AuthoritativeForbiddenView
      moduleTitle="Admin workspace"
      state={decision.state}
      message={decision.message}
      returnLabel={canReturnToDefault ? "Return to default branch" : "Sign out / use another account"}
      onReturnToDashboard={() => canReturnToDefault ? switchBranch(clearSelectedSchool) : void handleSignOut()}
      onSignOut={canReturnToDefault ? () => void handleSignOut() : undefined}
    />;
  }
  if (configured && !hasVerifiedBranding) {
    return <AuthoritativeForbiddenView moduleTitle="Admin workspace" state="reconciliation_required" message="The default-school context could not be verified. No workspace data has been opened. Retry after your school administrator reviews access." returnLabel="Retry access check" onReturnToDashboard={() => window.location.reload()} onSignOut={() => void handleSignOut()} />;
  }
  const moduleDenial = getWorkspaceModuleDenial("admin", pathname, schoolBranding?.features);
  const renderBranchSwitcher = (placement: "rail" | "drawer") => access?.state === "ready" ? <BranchSwitcher
    placement={placement}
    currentBranch={availableBranches?.find(branch => branch.schoolId === access.branch.schoolId) ?? { ...access.branch, status: "active", isHeadquarters: false }}
    availableBranches={availableBranches ?? []}
    onSelectBranch={branchScopedRoute ? async target => {
      if (!await requestDeparture({ kind: "branch", schoolId: target.schoolId })) return false;
      switchBranch(() => selectSchool(target.schoolId));
      return true;
    } : undefined}
    disabled={!branchScopedRoute}
    disabledReason={branchScopedRoute ? undefined : LEGACY_BRANCH_SWITCH_REASON}
  /> : undefined;
  return (
    <div className={`${styles.workspace} ${themeMode === "dark" ? "melo-first-bell dark" : "melo-first-bell"}`}>
    <WorkspaceNavbar
      key={`${session?.user.id ?? "demo"}:${access?.state === "ready" ? access.branch.schoolId : "default"}`}
      workspace="admin"
      currentPath={pathname}
      fullBleed={fullBleed}
      userName={session?.user.name}
      userRole={session?.user.role}
      themeMode={themeMode}
      accountTitle={getAdminRoleLabel(access)}
      workspaceAccess={access}
      branchScopedOnly={Boolean(selectedSchoolId)}
      schoolBranding={schoolBranding ?? null}
      syncSchoolFavicon
      onSignOut={handleSignOut}
      requestDeparture={requestDeparture}
      onNavigate={href => router.push(href)}
      onChangePassword={authClient.changePassword}
      renderShell={slots => <AdminWorkspaceFrame
        {...slots}
        pathname={pathname}
        schoolName={schoolBranding?.name ?? "Melo Admin"}
        fullBleed={fullBleed}
        focus={getAdminHomeFocus(access)}
        renderBranchSwitcher={renderBranchSwitcher}
        branchName={access?.state === "ready" && access.branch.name !== schoolBranding?.name ? access.branch.name : undefined}
        themeMode={themeMode}
        themeToggle={<ThemeToggle preference={preference} onChange={onChange} />}
        sidebar={{ collapsed: sidebarCollapsed, onToggle: toggleSidebar }}
        connectionStatus={configured ? <LiveConnectionStatus /> : undefined}
        access={access}
        features={schoolBranding?.features}
        branchScopedOnly={Boolean(selectedSchoolId)}
        searchSchoolId={configured ? activeSchoolId : undefined}
        notificationSchoolId={configured && access?.state === "ready" && (access.effectiveCapabilities.includes("audit.branch.view") || access.effectiveCapabilities.includes("audit.view")) ? activeSchoolId : undefined}
      />}
      renderLink={props => <Link key={props.href} href={props.href} className={props.className}>{props.children}</Link>}
    >
      <SchoolBrandingContext.Provider value={schoolBrandingContextValue}>
        {moduleDenial?.state === "module_disabled" ? <AuthoritativeForbiddenView moduleTitle="This module" state="module_disabled" message={moduleDenial.message} onReturnToDashboard={() => router.push("/")} /> : children}
      </SchoolBrandingContext.Provider>
    </WorkspaceNavbar>
    </div>
  );
}

function LiveConnectionStatus() {
  return <ConnectionIndicator {...useDraftConnection()} />;
}
