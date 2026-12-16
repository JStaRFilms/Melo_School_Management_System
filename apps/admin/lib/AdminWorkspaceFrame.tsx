"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Banknote, Bell, ClipboardList, GraduationCap, House, LayoutGrid, Search, Settings, Users } from "lucide-react";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  ADMIN_DOMAINS, ADMIN_DOMAIN_LABELS as domainLabels, ADMIN_TASK_DESCRIPTIONS, findAdminWorkspacePage, groupAdminDirectorySections, hasEffectiveCapability, isWorkspaceSectionActive,
  type AdminDomain, type ResolvedSchoolModuleFeatures, type ThemeMode, type WorkspaceAccessSummary, type WorkspaceNavbarProps, type WorkspaceSection,
} from "@school/shared";
import { AppShell, PageDirectory, WorkspaceDialog, type AppShellProps, type UiNavItem } from "@school/ui";
import { AdminRecordSearch } from "./AdminRecordSearch";

const domainIcons = { home: House, finance: Banknote, academics: GraduationCap, people: Users, admissions: ClipboardList, operations: Settings };

const NavigationContext = createContext<{ sections: WorkspaceSection[]; pathname: string; access?: WorkspaceAccessSummary }>({ sections: [], pathname: "" });
export function useAdminNavigation() { return useContext(NavigationContext); }
export function useAdminSections() { return useAdminNavigation().sections; }
const FeaturesContext = createContext<ResolvedSchoolModuleFeatures | undefined>(undefined);
export function useAdminFeatures() { return useContext(FeaturesContext); }

export function getAdminHomeFocus(access: WorkspaceAccessSummary | undefined) {
  if (access?.state === "ready" && access.membership?.isProprietor) return "school";
  if (hasEffectiveCapability(access, "academic.classes.manage") || hasEffectiveCapability(access, "academic.report_cards.preview")) return "academics";
  if (hasEffectiveCapability(access, "finance.reports.view")) return "finance";
  if (hasEffectiveCapability(access, "enrollment.applications.list")) return "admissions";
  return "school";
}

export function getAdminRoleLabel(access: WorkspaceAccessSummary | undefined) {
  if (access?.state !== "ready") return undefined;
  if (access.membership?.isProprietor) return "Proprietor";
  return access.displayTitle?.trim() || (access.compatibility.legacyRole === "admin" || access.compatibility.legacyIsSchoolAdmin ? "Administrator" : "Staff");
}

const utilityButton = "inline-flex h-11 min-w-11 items-center justify-center rounded-lg border border-ui-border bg-ui-surface text-ui-fg-muted hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg";

type FrameProps = Parameters<NonNullable<WorkspaceNavbarProps["renderShell"]>>[0] & {
  pathname: string;
  schoolName: string;
  fullBleed: boolean;
  focus: ReturnType<typeof getAdminHomeFocus>;
  renderBranchSwitcher: (placement: "rail" | "drawer") => ReactNode;
  branchName?: string;
  themeMode: ThemeMode;
  themeToggle: ReactNode;
  sidebar: NonNullable<AppShellProps["sidebar"]>;
  connectionStatus?: ReactNode;
  notificationSchoolId?: Id<"schools">;
  searchSchoolId?: Id<"schools">;
  access?: WorkspaceAccessSummary;
  features?: ResolvedSchoolModuleFeatures;
  branchScopedOnly?: boolean;
};

export function AdminWorkspaceFrame({
  pathname, schoolName, brandMark, accountMenu, status, content, sections, style, onClickCapture,
  fullBleed, focus, renderBranchSwitcher, branchName, themeMode, themeToggle, sidebar, connectionStatus, notificationSchoolId,
  searchSchoolId, access, features, branchScopedOnly = false,
}: FrameProps) {
  const [dialogState, setDialogState] = useState<{
    kind: AdminDomain | "more" | "search" | "notifications";
    pathname: string;
  } | null>(null);
  const dialog = dialogState?.pathname === pathname ? dialogState.kind : null;
  const setDialog = useCallback(
    (next: AdminDomain | "more" | "search" | "notifications" | null) => {
      setDialogState(next ? { kind: next, pathname } : null);
    },
    [pathname],
  );
  useEffect(() => {
    setDialogState((current) => (current && current.pathname !== pathname ? null : current));
  }, [pathname]);
  const [search, setSearch] = useState("");
  const [shortcut, setShortcut] = useState("Ctrl K");
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut("⌘ K");
  }, []);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const currentPage = findAdminWorkspacePage(pathname);
  const activeDomain = currentPage?.domain;
  const domainTitle = activeDomain ? domainLabels[activeDomain] : "Admin";
  const currentPageLabel = sections.find(section => section.href === pathname)?.label ?? currentPage?.nav?.label ?? currentPage?.platform?.label;
  const groups = ADMIN_DOMAINS.map(id => ({ id, links: sections.filter(section => section.domain === id) })).filter(group => group.links.length > 0);
  const openDirectory = useCallback((id: AdminDomain | "more" | "search") => { setSearch(""); setDialog(id); }, [setDialog]);
  const navItems = groups.map(({ id, links }): UiNavItem => {
    const Icon = domainIcons[id];
    // The registry orders Finance entry points. The permitted menu is still
    // available from the active Finance item and from More.
    const destination = id === "home" ? links[0] : id === "finance" && activeDomain !== "finance"
      ? links.find(link => link.task === "Billing") : undefined;
    return {
      id, label: domainLabels[id], icon: <Icon className="h-4 w-4" />,
      href: destination?.href,
      onSelect: destination ? undefined : () => openDirectory(id),
      active: activeDomain === id,
    };
  });
  const priority: AdminDomain[] = focus === "academics" ? ["academics", "people", "admissions"] :
    focus === "finance" ? ["finance", "people", "operations"] :
    focus === "admissions" ? ["admissions", "people", "academics"] : ["finance", "academics", "admissions"];
  const mobileItems = (["home", ...priority] as const).flatMap(id => navItems.filter(item => item.id === id));
  const activeItem = navItems.find(item => item.active);
  if (activeItem && !mobileItems.includes(activeItem)) {
    mobileItems.splice(Math.min(3, mobileItems.length), 1, activeItem);
  }
  const mobileNavItems = [...mobileItems, {
    id: "more", label: "More", icon: <LayoutGrid className="h-4 w-4" />,
    onSelect: () => openDirectory("more"), active: activeDomain !== undefined && !mobileItems.some(item => item.id === activeDomain),
  }];
  const isDirectory = Boolean(dialog && dialog !== "notifications" && dialog !== "search");

  useEffect(() => {
    if (!dialog || dialog === "notifications") return;
    // Native showModal assigns focus before the search field can take it.
    const frame = requestAnimationFrame(() => searchInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [dialog]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k";
      const editable = event.target instanceof HTMLElement && (event.target.isContentEditable || Boolean(event.target.closest("input, textarea, select, [role='textbox']")));
      const slash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !editable;
      if (searchTrigger.current && (command || slash) && !event.isComposing &&
          !event.defaultPrevented && !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) {
        event.preventDefault();
        searchTrigger.current.focus();
        openDirectory("search");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [openDirectory]);

  const exactSection = sections.find(section => section.href === pathname);
  const activeSection = exactSection ?? sections.find(section => section.domain === activeDomain && isWorkspaceSectionActive(section, pathname));
  const keywords = search.trim().toLowerCase().split(/\s+/);
  const matches = (section: WorkspaceSection) => {
    const haystack = [section.label, section.domain && domainLabels[section.domain], section.task,
      section.task && ADMIN_TASK_DESCRIPTIONS[section.task], ...(section.searchKeywords ?? [])].join(" ").toLowerCase();
    return keywords.every(word => haystack.includes(word));
  };
  const renderLink = useCallback<NonNullable<AppShellProps["renderLink"]>>(props => <Link {...props} />, []);
  const navigationValue = useMemo(() => ({ sections, pathname, access }), [sections, pathname, access]);
  const markActive = (links: WorkspaceSection[]) => links.map(link => ({ ...link, active: link === activeSection }));
  const results = dialog === "search" ? sections.filter(matches) : [];
  const directory = groups.filter(group => dialog === "more" || group.id === dialog)
    .flatMap(group => {
      const tasks = groupAdminDirectorySections(group.links.filter(matches));
      return tasks.length ? [{ id: group.id, tasks: tasks.map(task => ({ ...task, links: markActive(task.links) })) }] : [];
    });
  return (
    <FeaturesContext.Provider value={features}>
    <NavigationContext.Provider value={navigationValue}>
      <AppShell
        style={style}
        scrollResetKey={pathname}
        onClickCapture={event => {
          if (dialog && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.target instanceof Element) {
            // Release native modal focus before the unsaved-changes guard opens its own dialog.
            const modal = event.target.closest("dialog a[href]")?.closest("dialog");
            if (modal) { modal.close(); setDialog(null); }
          }
          onClickCapture(event);
        }}
        dark={themeMode === "dark"}
        fullBleed={fullBleed}
        contentClassName={`mx-auto w-full min-w-0 max-w-[1180px] px-3.5 min-[721px]:px-[25px]${activeDomain === "home" ? " pb-3 pt-4 min-[721px]:pb-3.5 min-[721px]:pt-6" : ""}`}
        sidebar={sidebar}
        brandSlot={<div className="flex min-w-0 items-center gap-2.5 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:justify-center">
          {brandMark}
          <div className="min-w-0 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:hidden">
            <p className="truncate text-sm font-extrabold leading-tight">{schoolName}</p>
            {branchName && <p className="mt-0.5 truncate text-[11px] font-semibold text-ui-fg-muted">{branchName}</p>}
          </div>
        </div>}
        headerTitle={<>
          {domainTitle}
          {sidebar.collapsed && currentPageLabel && currentPageLabel !== domainTitle && <span className="hidden min-[1200px]:inline"> / {currentPageLabel}</span>}
        </>}
        compactHeaderContext={branchName ? `${schoolName} · ${branchName}` : schoolName}
        headerCenter={<>
          {connectionStatus}
          {(sections.length > 0 || searchSchoolId) && <button type="button" ref={searchTrigger} onClick={() => openDirectory("search")} aria-label="Search pages and records" aria-haspopup="dialog" className={`${utilityButton} gap-2 text-xs font-[650] min-[721px]:w-[216px] min-[721px]:justify-start min-[721px]:px-2.5`}>
            <Search aria-hidden="true" className="h-4 w-4" /><span className="hidden min-[721px]:inline">Find a page</span><kbd aria-hidden="true" className="ml-auto hidden rounded border border-ui-border px-1 py-0.5 font-[family-name:var(--melo-font-mono)] text-[10px] min-[721px]:inline">{shortcut}</kbd>
          </button>}
          <button type="button" aria-label="Notifications" aria-haspopup="dialog" className={utilityButton} onClick={() => setDialog("notifications")}><Bell aria-hidden="true" className="h-4 w-4" /></button>
          {themeToggle}
        </>}
        headerRight={accountMenu}
        status={status}
        navItems={navItems}
        mobileNavItems={mobileNavItems}
        railFooter={<div className="min-h-[57px] w-full min-w-0 pb-[68px]">{renderBranchSwitcher("rail")}</div>}
        renderLink={renderLink}
        overlay={dialog && <WorkspaceDialog key={dialog} dismissOnBackdrop placement={isDirectory ? "directory" : "center"} title={dialog === "search" ? "Search pages and records" : dialog === "notifications" ? "Notifications" : dialog === "more" ? "More" : domainLabels[dialog]} onClose={() => setDialog(null)}>
          {dialog === "search" ? <>
            <input ref={searchInput} type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100} aria-label="Find a page or record" placeholder="Name, class or page" className="mb-3 min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface-subtle px-3 text-sm text-ui-fg" />
            {searchSchoolId ? <AdminRecordSearch search={search} schoolId={searchSchoolId} access={access} branchScopedOnly={branchScopedOnly} hasPages={results.length > 0} /> : null}
            {results.length ? <div className="mt-3"><PageDirectory groups={[{ title: "Pages", links: markActive(results) }]} renderLink={renderLink} /></div>
              : !searchSchoolId && <p role="status" className="px-2 py-3 text-sm text-ui-fg-muted">No pages match your search.</p>}
          </> : dialog === "notifications" ? notificationSchoolId
            ? <AdminNotifications schoolId={notificationSchoolId} canOpenAudit={sections.some(section => section.href === "/admin/audit")} />
            : <p className="py-2 text-sm text-ui-fg-muted">Notifications aren’t available for this account.</p>
          : <div className="space-y-4">
            {dialog === "more" && <div className="empty:hidden min-[721px]:hidden">{renderBranchSwitcher("drawer")}</div>}
            <input ref={searchInput} type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100}
              aria-label="Find a page" placeholder={dialog === "more" ? "Find a page" : `Search ${domainLabels[dialog]}`}
              className="min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface-subtle px-3 text-sm text-ui-fg focus-visible:outline focus-visible:outline-ui-accent-fg" />
            {directory.length ? directory.map(({ id, tasks }) => <div key={id}>
              {dialog === "more" && <p className="mb-2 text-lg font-extrabold text-ui-fg">{domainLabels[id]}</p>}
              <PageDirectory groups={tasks} renderLink={renderLink} />
            </div>) : <p role="status" className="py-2 text-sm text-ui-fg-muted">No pages match your search.</p>}
          </div>}
        </WorkspaceDialog>}
      >
        {content}
      </AppShell>
    </NavigationContext.Provider>
    </FeaturesContext.Provider>
  );
}

function AdminNotifications({ schoolId, canOpenAudit }: { schoolId: Id<"schools">; canOpenAudit: boolean }) {
  const queries = useMemo(() => ({ alerts: { query: api.functions.academic.audit.listAuditAlerts, args: { schoolId } } }), [schoolId]);
  const { alerts } = useQueries(queries);
  if (alerts instanceof Error) return <p role="alert" className="py-2 text-sm text-ui-fg-muted">Couldn’t load leadership alerts. Close this panel and try again.</p>;
  if (alerts === undefined) return <p role="status" className="py-2 text-sm text-ui-fg-muted">Loading leadership alerts…</p>;
  type Alerts = FunctionReturnType<typeof api.functions.academic.audit.listAuditAlerts>;
  const recent: Alerts = alerts;
  return <>
    {recent.length > 0 ? <ul className="divide-y divide-ui-border">
      {recent.map(alert => <li key={alert._id} className="py-3">
        <p className="break-words text-sm font-bold">{alert.title}</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ui-fg-muted">{alert.message}</p>
      </li>)}
    </ul> : <p className="py-2 text-sm text-ui-fg-muted">No leadership alerts to review.</p>}
    {canOpenAudit && <Link href="/admin/audit" className="inline-flex min-h-11 items-center text-xs font-bold text-ui-accent-fg">Open audit history</Link>}
  </>;
}
