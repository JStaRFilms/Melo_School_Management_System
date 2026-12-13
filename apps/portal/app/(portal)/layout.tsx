"use client";

import { Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Bell, BookOpen, ClipboardList, CreditCard, Ellipsis, FileText, Home } from "lucide-react";
import { AppShell, NavControl, ThemeToggle, useThemePreference, WorkspaceDialog } from "@school/ui";
import { useQuery, useConvexAuth, useConvexConnectionState } from "convex/react";
import { WorkspaceConnectionStatus } from "@school/shared/drafts";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  AuthoritativeForbiddenView,
  WorkspaceNavbar,
  MeloLoader,
  SchoolSuspendedLockScreen,
  getWorkspaceModuleDenial,
  isWorkspaceSectionActive,
  type WorkspaceNavbarProps,
} from "@school/shared";
import { authClient } from "@/auth-client";
import { useAuth } from "@/AuthProvider";
import { isConvexConfigured } from "@/convex-runtime";

// Presentation only; destinations and eligibility still come from WorkspaceNavbar.
const sectionIcons = new Map([
  ["/", Home], ["/report-cards", FileText], ["/results", ClipboardList],
  ["/learning/topics", BookOpen], ["/notifications", Bell], ["/billing", CreditCard],
]);

function withStudentContext(href: string, studentId: Id<"students">) {
  const url = new URL(href, "http://portal.local");
  url.searchParams.set("studentId", String(studentId));
  return `${url.pathname}${url.search}${url.hash}`;
}

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="flex min-h-screen w-full items-center justify-center bg-ui-bg"><MeloLoader message="Preparing your portal..." /></div>}>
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

  const { mode, preference, onChange } = useThemePreference(!isConvexConfigured() || (
    isAuthenticated && canAccessPortal === true && shellContext !== undefined && schoolBranding !== undefined && schoolBranding?.status !== "suspended"
  ));
  const [moreAt, setMoreAt] = useState<string>();
  const locationKey = `${pathname}?${searchParams}`;
  const renderLink: WorkspaceNavbarProps["renderLink"] = ({ href, ...props }) => {
    const destination = shellContext ? withStudentContext(href, shellContext.selectedStudentId) : href;
    return <Link key={destination} href={destination} {...props} onClick={() => setMoreAt(undefined)} />;
  };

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

  if (isConvexConfigured() && !isLoading && isAuthenticated && canAccessPortal === false) {
    return <AuthoritativeForbiddenView moduleTitle="Family portal" message="This account is not linked to an accessible student or family. Staff branch membership does not grant family portal access." returnLabel="Sign out / use another account" onReturnToDashboard={() => void handleSignOut()} />;
  }

  if (
    isConvexConfigured() &&
    (isLoading ||
      !isAuthenticated ||
      canAccessPortal === undefined ||
      !canAccessPortal ||
      shellContext === undefined ||
      schoolBranding === undefined)
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ui-bg w-full">
        <MeloLoader message="Preparing your portal..." />
      </div>
    );
  }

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
    <WorkspaceNavbar
      workspace="portal"
      currentPath={pathname}
      themeMode={mode}
      userName={shellContext?.viewerName}
      userRole={shellContext?.viewerRole}
      schoolBranding={schoolBranding ?? null}
      syncSchoolFavicon
      onSignOut={handleSignOut}
      onNavigate={href => router.push(href)}
      onChangePassword={authClient.changePassword}
      accountSettingsHref={shellContext?.viewerRole === "parent" ? `/settings?schoolId=${shellContext.schoolId}` : undefined}
      renderLink={renderLink}
      renderShell={({ brandMark, accountMenu, status, content, sections, style }) => {
        const items = sections.map(section => {
          const Icon = sectionIcons.get(section.href) ?? FileText;
          return { id: section.href, href: section.href, label: section.label, icon: <Icon className="size-[18px]" />, active: isWorkspaceSectionActive(section, pathname) };
        });
        const dock = ["/", "/report-cards", "/billing", "/notifications"].flatMap(href => items.filter(item => item.href === href));
        const extra = items.filter(item => !dock.includes(item));
        return <AppShell
          dark={mode === "dark"}
          fullBleed={pathname === "/report-cards"}
          contentClassName="w-full"
          style={style}
          brandSlot={brandMark}
          headerTitle="Family portal"
          headerRight={<><ThemeToggle preference={preference} onChange={onChange} />{accountMenu}</>}
          status={<>{isConvexConfigured() && <div className="rc-no-print px-3.5"><LiveConnectionStatus /></div>}{status}</>}
          navItems={items}
          mobileNavItems={extra.length ? [...dock, { id: "more", label: "More", icon: <Ellipsis className="size-[18px]" />, active: extra.some(item => item.active), onSelect: () => setMoreAt(locationKey) }] : dock}
          renderLink={renderLink}
          overlay={moreAt === locationKey && extra.length > 0 && <WorkspaceDialog title="More family tools" onClose={() => setMoreAt(undefined)}>
            <nav aria-label="More family tools">{extra.map(item => <NavControl key={item.id} item={item} renderLink={renderLink} />)}</nav>
          </WorkspaceDialog>}
        >{content}</AppShell>;
      }}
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
    </WorkspaceNavbar>
  );
}

function LiveConnectionStatus() {
  const connection = useConvexConnectionState();
  const auth = useConvexAuth();
  return <WorkspaceConnectionStatus connected={connection.isWebSocketConnected} authenticated={auth.isAuthenticated && !auth.isLoading} />;
}
