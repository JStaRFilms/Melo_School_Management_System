"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, ClipboardList, Ellipsis, FileText, Home, ListChecks, Video } from "lucide-react";
import { AppShell, ConnectionIndicator, NavControl, ThemeToggle, useThemePreference, WorkspaceDialog } from "@school/ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  AuthoritativeForbiddenView, BranchSwitcher, MeloLoader, WorkspaceNavbar,
  getBranchScopedWorkspaceAccess, getLegacyWorkspaceAccess, getWorkspaceModuleDenial,
  getWorkspaceCapabilityDenial, isTeacherAssignmentRequiredRoute,
  isWorkspaceBranchScopedRoute, isWorkspaceSectionActive, LEGACY_BRANCH_SWITCH_REASON,
  type WorkspaceNavbarProps,
} from "@school/shared";
import { useAuth } from "@/lib/AuthProvider";
import { TeacherRouteAccessContext } from "@/lib/TeacherRouteAccessContext";
import { useDepartureGuard } from "@school/shared/drafts";
import { useDraftConnection } from "@/lib/useDraftConnection";
import { authClient } from "@/lib/auth-client";
import { isConvexConfigured } from "@/lib/convex-runtime";

// Presentation only; destinations and eligibility still come from WorkspaceNavbar.
const sectionIcons = new Map([
  ["/", Home], ["/assessments/exams/entry", ListChecks], ["/assessments/report-card-workbench", ClipboardList],
  ["/enrollment/subjects", FileText], ["/planning", BookOpen], ["/planning/library", BookOpen], ["/planning/videos", Video],
]);

function clearBranchUrlContext() {
  const url = new URL(window.location.href);
  const releaseKind = url.searchParams.get("releaseKind");
  url.search = "";
  if (releaseKind === "midterm_ca" || releaseKind === "full_term") url.searchParams.set("releaseKind", releaseKind);
  url.hash = "";
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}

/** Selected-school context is mounted only for audited teacher routes. */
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
  const getRouteAccess = (href: string) => {
    if (selectedSchoolId) return getBranchScopedWorkspaceAccess("teacher", href, access);
    const legacyDecision = getLegacyWorkspaceAccess("teacher", access);
    return legacyDecision.state === "allowed"
      ? getWorkspaceCapabilityDenial("teacher", href, access) ?? legacyDecision
      : legacyDecision;
  };
  const capabilityDecision = getRouteAccess(pathname);
  const activeSchoolId = access?.state === "ready" ? access.branch.schoolId as Id<"schools"> : undefined;
  const canLoad = configured && !isLoading && isAuthenticated && capabilityDecision.state === "allowed";
  const canQueryWorkspaceData =
    configured &&
    isAuthenticated &&
    workspaceAccess?.state === "ready" &&
    capabilityDecision.state === "allowed";
  const assignmentQueryRequired =
    access?.state === "ready" &&
    access.compatibility.legacyRole === "teacher" &&
    !access.compatibility.legacyIsSchoolAdmin;
  const hasTeacherAssignments = useQuery(
    api.functions.academic.teacherSelectors.hasTeacherAssignments,
    canQueryWorkspaceData && assignmentQueryRequired && activeSchoolId
      ? { schoolId: activeSchoolId }
      : "skip",
  );
  const assignmentDenied =
    assignmentQueryRequired && hasTeacherAssignments === false;
  const assignmentRouteDenied =
    assignmentDenied && isTeacherAssignmentRequiredRoute(pathname);
  const schoolBranding = useQuery(
    api.functions.academic.schoolBranding.getCurrentSchoolBranding,
    canQueryWorkspaceData && activeSchoolId ? { schoolId: activeSchoolId } : "skip",
  );

  const verifiedBranding = schoolBranding && access?.state === "ready" && schoolBranding.schoolId === access.branch.schoolId && schoolBranding.status === "active";
  const showLoader = configured && (isLoading || capabilityDecision.state === "loading" ||
    (assignmentQueryRequired && capabilityDecision.state === "allowed" && hasTeacherAssignments === undefined) ||
    (capabilityDecision.state === "allowed" && schoolBranding === undefined));
  const { mode, preference, onChange } = useThemePreference(showLoader || !configured || (canLoad && Boolean(verifiedBranding)));
  const [moreAt, setMoreAt] = useState<string>();
  const renderLink: WorkspaceNavbarProps["renderLink"] = ({ href, ...props }) => <Link key={href} href={href} {...props} />;

  useEffect(() => {
    if (configured && !isLoading && capabilityDecision.state === "unauthenticated") {
      router.replace(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
    }
  }, [configured, isLoading, capabilityDecision.state, pathname, router]);

  const handleSignOut = async () => {
    await signOut();
    window.location.assign("/sign-in");
  };

  if (showLoader) return <MeloLoader fullScreen message="Checking workspace access…" />;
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
      <div className="min-h-screen bg-ui-bg text-ui-fg flex flex-col items-center justify-center gap-4 px-4 py-10">
        {showWorkspacePicker && (
          <section
            aria-label="Switch teacher workspace"
            className="w-full max-w-md rounded-xl border border-ui-border bg-ui-surface p-5 space-y-3"
          >
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                Available teacher workspaces
              </p>
              <p className="text-sm text-ui-fg-muted">
                Your default school does not have teacher access. Select a school where you are a teacher to open the workspace.
              </p>
            </div>
            <div className="space-y-2">
              {eligibleTeacherBranches.map((branch) => (
                <button
                  key={branch.schoolId}
                  type="button"
                  onClick={() => {
                    clearBranchUrlContext();
                    selectSchool(branch.schoolId);
                    if (!branchScopedRoute) router.replace("/");
                  }}
                  className="flex min-h-11 w-full items-center justify-between rounded-lg border border-ui-border bg-ui-surface px-3.5 py-2.5 text-left text-sm font-semibold hover:bg-ui-surface-subtle"
                >
                  <span>{branch.name}</span>
                  <span className="text-xs font-medium text-ui-fg-muted">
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
          onReturnToDashboard={() => {
            if (!canReturnToDefault) return void handleSignOut();
            clearBranchUrlContext();
            clearSelectedSchool();
          }}
          onSignOut={canReturnToDefault ? () => void handleSignOut() : undefined}
        />
      </div>
    );
  }
  if (configured && !verifiedBranding) {
    return <AuthoritativeForbiddenView moduleTitle="Teacher workspace" state="reconciliation_required" message="The active school context could not be verified. No workspace data has been opened. Retry after your school administrator reviews access." returnLabel="Retry access check" onReturnToDashboard={() => window.location.reload()} onSignOut={() => void handleSignOut()} />;
  }
  const moduleDenial = getWorkspaceModuleDenial("teacher", pathname, schoolBranding?.features);
  const canOpenRoute = (href: string) =>
    getRouteAccess(href).state === "allowed" &&
    !(assignmentDenied && isTeacherAssignmentRequiredRoute(href)) &&
    !getWorkspaceModuleDenial("teacher", href, schoolBranding?.features);
  const branchSwitcher = access?.state === "ready" ? <BranchSwitcher
    placement="header"
    currentBranch={availableBranches?.find(branch => branch.schoolId === access.branch.schoolId) ?? { ...access.branch, status: "active", isHeadquarters: false }}
    availableBranches={availableBranches ?? []}
    onSelectBranch={branchScopedRoute ? async target => {
      if (!await requestDeparture({ kind: "branch", schoolId: target.schoolId })) return false;
      clearBranchUrlContext();
      setMoreAt(undefined);
      selectSchool(target.schoolId);
      return true;
    } : undefined}
    disabled={!branchScopedRoute}
    disabledReason={branchScopedRoute ? undefined : LEGACY_BRANCH_SWITCH_REASON}
  /> : undefined;
  return (
    <WorkspaceNavbar
      key={`${session?.user.id ?? "demo"}:${access?.state === "ready" ? access.branch.schoolId : "default"}`}
      workspace="teacher"
      currentPath={pathname}
      themeMode={mode}
      userName={session?.user.name}
      userRole={session?.user.role}
      workspaceAccess={access}
      branchScopedOnly={Boolean(selectedSchoolId)}
      teacherHasAssignments={!assignmentDenied}
      schoolBranding={schoolBranding ?? null}
      syncSchoolFavicon
      onSignOut={handleSignOut}
      requestDeparture={requestDeparture}
      onNavigate={href => { setMoreAt(undefined); router.push(href); }}
      onChangePassword={authClient.changePassword}
      renderLink={renderLink}
      renderShell={({ brandMark, accountMenu, status, content, sections, style, onClickCapture }) => {
        const items = sections.map(section => {
          const Icon = sectionIcons.get(section.href) ?? FileText;
          return { id: section.href, href: section.href, label: section.label, icon: <Icon className="size-[18px]" />, active: isWorkspaceSectionActive(section, pathname) };
        });
        const dock = ["/", "/assessments/exams/entry", "/assessments/report-card-workbench", "/planning"].flatMap(href => items.filter(item => item.href === href));
        const extra = items.filter(item => !dock.includes(item));
        return <AppShell
          dark={mode === "dark"}
          style={style}
          fullBleed={fullBleed}
          scrollResetKey={pathname}
          contentClassName={fullBleed ? undefined : "mx-auto w-full max-w-[1360px] px-4 py-5 sm:px-6 sm:py-7"}
          onClickCapture={onClickCapture}
          brandSlot={brandMark}
          headerTitle="Teacher workspace"
          headerRight={<>{configured && <LiveConnectionStatus />}<ThemeToggle preference={preference} onChange={onChange} />{accountMenu}</>}
          status={<>{branchSwitcher && <div className="rc-no-print border-b border-ui-border px-3.5 py-1 empty:hidden min-[721px]:px-[25px]">{branchSwitcher}</div>}{status}</>}
          navItems={items}
          mobileNavItems={extra.length ? [...dock, { id: "more", label: "More", icon: <Ellipsis className="size-[18px]" />, active: extra.some(item => item.active), onSelect: () => setMoreAt(pathname) }] : dock}
          renderLink={renderLink}
          overlay={moreAt === pathname && extra.length > 0 && <WorkspaceDialog dismissOnBackdrop title="More teacher tools" onClose={() => setMoreAt(undefined)}>
            <nav aria-label="More teacher tools">{extra.map(item => <NavControl key={item.id} item={item} renderLink={renderLink} />)}</nav>
          </WorkspaceDialog>}
        >{content}</AppShell>;
      }}
    >
      {assignmentRouteDenied ? (
        <section role="alert" className="mx-auto flex min-h-[60vh] max-w-2xl items-center px-6 py-12" aria-labelledby="assignment-required-title">
          <div className="w-full rounded-xl border border-ui-border bg-ui-surface p-6 text-center sm:p-8">
            <p className="text-sm font-semibold text-ui-accent-fg">You are signed in</p>
            <h1 id="assignment-required-title" className="mt-2 text-2xl font-extrabold text-ui-fg">
              No class or subject assignment yet
            </h1>
            <p className="mt-3 text-sm leading-6 text-ui-fg-muted">
              {session?.user.name ? `${session.user.name}, ` : ""}your account is active at {schoolBranding?.name ?? "this school"}, but this page requires an active form-teacher or subject-teacher assignment. Contact your school administrator to receive one.
            </p>
            <button
              type="button"
              className="mt-6 rounded-lg bg-[var(--school-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--school-primary-contrast)]"
              onClick={() => {
                if (selectedSchoolId) {
                  clearBranchUrlContext();
                  clearSelectedSchool();
                }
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
            <div role="status" className="mx-auto mt-5 max-w-4xl rounded-xl border border-ui-border bg-ui-surface px-5 py-4">
              <p className="font-semibold text-ui-fg">No class or subject has been assigned yet.</p>
              <p className="mt-1 text-sm text-ui-fg-muted">You can continue using the available Teacher tools. Contact your school administrator before using class-based assessment and enrollment pages.</p>
            </div>
          ) : null}
          <TeacherRouteAccessContext.Provider value={canOpenRoute}>
            {children}
          </TeacherRouteAccessContext.Provider>
        </>
      )}
    </WorkspaceNavbar>
  );
}

function LiveConnectionStatus() {
  return <ConnectionIndicator {...useDraftConnection()} />;
}
