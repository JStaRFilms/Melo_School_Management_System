"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BookOpen, ClipboardList, CreditCard, Ellipsis, FileText, Home } from "lucide-react";
import { AppShell, NavControl, ThemeToggle, WorkspaceDialog, type useThemePreference } from "@school/ui";
import { useConvexAuth, useConvexConnectionState } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceConnectionStatus } from "@school/shared/drafts";
import { WorkspaceNavbar, isWorkspaceSectionActive, type WorkspaceNavbarProps } from "@school/shared";
import { authClient } from "@/auth-client";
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

export function PortalWorkspaceShell({
  children, pathname, locationKey, shellContext, schoolBranding, theme, onSignOut,
}: {
  children: ReactNode;
  pathname: string;
  locationKey: string;
  shellContext?: FunctionReturnType<typeof api.functions.portal.getPortalShellContext>;
  schoolBranding: WorkspaceNavbarProps["schoolBranding"];
  theme: ReturnType<typeof useThemePreference>;
  onSignOut: () => Promise<void>;
}) {
  const router = useRouter();
  const { mode, preference, onChange } = theme;
  const [moreAt, setMoreAt] = useState<string>();
  const renderLink: WorkspaceNavbarProps["renderLink"] = ({ href, ...props }) => {
    const destination = shellContext ? withStudentContext(href, shellContext.selectedStudentId) : href;
    return <Link key={destination} href={destination} {...props} onClick={() => setMoreAt(undefined)} />;
  };

  return (
    <WorkspaceNavbar
      workspace="portal"
      currentPath={pathname}
      themeMode={mode}
      userName={shellContext?.viewerName}
      userRole={shellContext?.viewerRole}
      schoolBranding={schoolBranding ?? null}
      syncSchoolFavicon
      onSignOut={onSignOut}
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
      {children}
    </WorkspaceNavbar>
  );
}

function LiveConnectionStatus() {
  const connection = useConvexConnectionState();
  const auth = useConvexAuth();
  return <WorkspaceConnectionStatus connected={connection.isWebSocketConnected} authenticated={auth.isAuthenticated && !auth.isLoading} />;
}
