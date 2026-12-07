"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  AuthoritativeForbiddenView, BranchSwitcher, MeloLoader, WorkspaceNavbar,
  getBranchScopedWorkspaceAccess, getLegacyWorkspaceAccess, getWorkspaceModuleDenial,
  getWorkspaceCapabilityDenial, isTeacherAssignmentRequiredRoute,
  isWorkspaceBranchScopedRoute, LEGACY_BRANCH_SWITCH_REASON,
} from "@school/shared";
import { useAuth } from "@/lib/AuthProvider";
import { useDepartureGuard, WorkspaceConnectionStatus } from "@school/shared/drafts";
import { useDraftConnection } from "@/lib/useDraftConnection";
import { authClient } from "@/lib/auth-client";
import { isConvexConfigured } from "@/lib/convex-runtime";

/** Selected-school context is mounted only for fully explicit, assignment-checked teacher routes. */
export function StaffWorkspace({ children, fullBleed = false }: { children: ReactNode; fullBleed?: boolean }) {
  const {
    session, workspaceAccess, availableBranches, selectedSchoolId, selectSchool,
    clearSelectedSchool, isAuthenticated, isLoading, signOut,
  } = useAuth();
  const { requestDeparture } = useDepartureGuard();
  const pathname = usePathname();
  const router = useRouter();
  const configured = isConvexConfigured();
  const access = !isLoading && !isAuthenticated ? { state: "unauthenticated" as const } : workspaceAccess;
  const branchScopedRoute = isWorkspaceBranchScopedRoute("teacher", pathname);
  const shellDecision = selectedSchoolId
    ? getBranchScopedWorkspaceAccess("teacher", pathname, access)
    : getLegacyWorkspaceAccess("teacher", access);
  const capabilityDecision = shellDecision.state === "allowed" && !selectedSchoolId
    ? getWorkspaceCapabilityDenial("teacher", pathname, access) ?? shellDecision
    : shellDecision;
  const activeSchoolId = access?.state === "ready" ? access.branch.schoolId as Id<"schools"> : undefined;
  const canLoad = configured && !isLoading && isAuthenticated && capabilityDecision.state === "allowed";
  const assignmentQueryRequired =
    access?.state === "ready" &&
    access.compatibility.legacyRole === "teacher" &&
    !access.compatibility.legacyIsSchoolAdmin;
  const hasTeacherAssignments = useQuery(
    api.functions.academic.teacherSelectors.hasTeacherAssignments,
    canLoad && assignmentQueryRequired && activeSchoolId
      ? { schoolId: activeSchoolId }
      : "skip",
  );
  const assignmentDenied =
    assignmentQueryRequired && hasTeacherAssignments === false;
  const assignmentRouteDenied =
    assignmentDenied && isTeacherAssignmentRequiredRoute(pathname);
  const schoolBranding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    canLoad && activeSchoolId ? { schoolId: activeSchoolId } : "skip",
  );

  useEffect(() => {
    if (configured && !isLoading && capabilityDecision.state === "unauthenticated") {
      router.replace(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
    }
  }, [configured, isLoading, capabilityDecision.state, pathname, router]);

  const handleSignOut = async () => {
    await signOut();
    window.location.assign("/sign-in");
  };

  if (configured && (isLoading || capabilityDecision.state === "loading" ||
    (assignmentQueryRequired && capabilityDecision.state === "allowed" && hasTeacherAssignments === undefined) ||
    (capabilityDecision.state === "allowed" && schoolBranding === undefined))) {
    return <MeloLoader message="Checking workspace access…" />;
  }
  if (configured && capabilityDecision.state !== "allowed" && capabilityDecision.state !== "loading") {
    const canReturnToDefault = Boolean(selectedSchoolId);
    const eligibleTeacherBranches = (availableBranches ?? []).filter((branch) => {
      if (branch.schoolId === activeSchoolId) return false;
      if (branch.legacyRole) {
        return branch.legacyRole === "teacher" || branch.legacyRole === "admin";
      }
      return false;
    });
    const showWorkspacePicker =
      capabilityDecision.state === "forbidden" &&
      !selectedSchoolId &&
      eligibleTeacherBranches.length > 0;

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-4 px-4 py-10">
        {showWorkspacePicker && (
          <section
            aria-label="Switch teacher workspace"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
          >
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Available teacher workspaces
              </p>
              <p className="text-sm text-slate-600">
                Your default school does not have teacher access. Select a school where you are a teacher to open the workspace.
              </p>
            </div>
            <div className="space-y-2">
              {eligibleTeacherBranches.map((branch) => (
                <button
                  key={branch.schoolId}
                  type="button"
                  onClick={() => {
                    selectSchool(branch.schoolId);
                    router.replace(branchScopedRoute ? pathname : "/");
                  }}
                  className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-sm font-semibold text-slate-900 hover:bg-slate-100 transition"
                >
                  <span>{branch.name}</span>
                  <span className="text-xs font-medium text-slate-500">
                    {branch.membershipRoleTitle ?? "Teacher"}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        <AuthoritativeForbiddenView
          moduleTitle="Teacher workspace"
          state={capabilityDecision.state}
          message={capabilityDecision.message}
          returnLabel={canReturnToDefault ? "Return to default branch" : "Sign out / use another account"}
          onReturnToDashboard={() => canReturnToDefault ? clearSelectedSchool() : void handleSignOut()}
          onSignOut={canReturnToDefault ? () => void handleSignOut() : undefined}
        />
      </div>
    );
  }
  if (configured && (!schoolBranding || access?.state !== "ready" || schoolBranding.schoolId !== access.branch.schoolId || schoolBranding.status !== "active")) {
    return <AuthoritativeForbiddenView moduleTitle="Teacher workspace" state="reconciliation_required" message="The active school context could not be verified. No workspace data has been opened. Retry after your school administrator reviews access." returnLabel="Retry access check" onReturnToDashboard={() => window.location.reload()} onSignOut={() => void handleSignOut()} />;
  }
  const moduleDenial = getWorkspaceModuleDenial("teacher", pathname, schoolBranding?.features);
  return (
    <WorkspaceNavbar
      key={`${session?.user.id ?? "demo"}:${access?.state === "ready" ? access.branch.schoolId : "default"}`}
      workspace="teacher"
      currentPath={pathname}
      fullBleed={fullBleed}
      connectionStatus={configured ? <LiveConnectionStatus /> : undefined}
      userName={session?.user.name}
      userRole={session?.user.role}
      workspaceAccess={access}
      branchScopedOnly={Boolean(selectedSchoolId)}
      teacherHasAssignments={!assignmentDenied}
      schoolBranding={schoolBranding ?? null}
      syncSchoolFavicon
      onSignOut={handleSignOut}
      requestDeparture={requestDeparture}
      onNavigate={href => router.push(href)}
      onChangePassword={authClient.changePassword}
      branchSwitcher={access?.state === "ready" ? <BranchSwitcher
        currentBranch={availableBranches?.find(branch => branch.schoolId === access.branch.schoolId) ?? { ...access.branch, status: "active", isHeadquarters: false }}
        availableBranches={availableBranches ?? []}
        onSelectBranch={branchScopedRoute ? async target => {
          if (!await requestDeparture({ kind: "branch", schoolId: target.schoolId })) return false;
          selectSchool(target.schoolId);
          router.replace(pathname);
          return true;
        } : undefined}
        disabled={!branchScopedRoute}
        disabledReason={branchScopedRoute ? undefined : LEGACY_BRANCH_SWITCH_REASON}
      /> : undefined}
      renderLink={props => <Link key={props.href} href={props.href} className={props.className}>{props.children}</Link>}
    >
      {assignmentRouteDenied ? (
        <section role="alert" className="mx-auto flex min-h-[60vh] max-w-2xl items-center px-6 py-12" aria-labelledby="assignment-required-title">
          <div className="w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <p className="text-sm font-semibold text-[var(--school-primary)]">You are signed in</p>
            <h1 id="assignment-required-title" className="mt-2 text-2xl font-semibold text-slate-950">
              No class or subject assignment yet
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {session?.user.name ? `${session.user.name}, ` : ""}your account is active at {schoolBranding?.name ?? "this school"}, but this page requires an active form-teacher or subject-teacher assignment. Contact your school administrator to receive one.
            </p>
            <button
              type="button"
              className="mt-6 rounded-lg bg-[var(--school-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--school-primary-contrast)]"
              onClick={() => {
                if (selectedSchoolId) clearSelectedSchool();
                router.push("/");
              }}
            >
              Go to teacher dashboard
            </button>
          </div>
        </section>
      ) : moduleDenial?.state === "module_disabled" ? (
        <AuthoritativeForbiddenView moduleTitle="This module" state="module_disabled" message={moduleDenial.message} onReturnToDashboard={() => router.push("/")} />
      ) : (
        <>
          {assignmentDenied && pathname === "/" ? (
            <div role="status" className="mx-auto mt-6 max-w-5xl rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
              <p className="font-semibold text-slate-950">No class or subject has been assigned yet.</p>
              <p className="mt-1 text-sm text-slate-600">You can continue using the available Teacher tools. Contact your school administrator before using class-based assessment and enrollment pages.</p>
            </div>
          ) : null}
          {children}
        </>
      )}
    </WorkspaceNavbar>
  );
}

function LiveConnectionStatus() {
  return <WorkspaceConnectionStatus {...useDraftConnection()} />;
}
