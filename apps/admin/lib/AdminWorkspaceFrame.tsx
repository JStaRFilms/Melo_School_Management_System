"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Banknote, Bell, ClipboardList, GraduationCap, House, LayoutGrid, Moon, Search, Settings, Sun, Users } from "lucide-react";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import {
  ADMIN_DOMAINS, findAdminWorkspacePage, hasEffectiveCapability,
  type AdminDomain, type ResolvedSchoolModuleFeatures, type ThemeMode, type WorkspaceAccessSummary, type WorkspaceNavbarProps, type WorkspaceSection,
} from "@school/shared";
import { AppShell, WorkspaceDialog, type AppShellProps, type UiNavItem } from "@school/ui";
import { AdminRecordSearch } from "./AdminRecordSearch";

const domainLabels = { home: "Home", finance: "Finance", academics: "Academics", people: "People", admissions: "Admissions", operations: "Operations" } satisfies Record<AdminDomain, string>;
const domainIcons = { home: House, finance: Banknote, academics: GraduationCap, people: Users, admissions: ClipboardList, operations: Settings };

const SectionsContext = createContext<WorkspaceSection[]>([]);
export function useAdminSections() { return useContext(SectionsContext); }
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
  branchSwitcher: ReactNode;
  branchName?: string;
  themeMode: ThemeMode;
  onToggleTheme: () => void;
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
  fullBleed, focus, branchSwitcher, branchName, themeMode, onToggleTheme, sidebar, connectionStatus, notificationSchoolId,
  searchSchoolId, access, features, branchScopedOnly = false,
}: FrameProps) {
  const [dialog, setDialog] = useState<AdminDomain | "more" | "search" | "notifications" | null>(null);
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
  const navItems = groups.map(({ id, links }): UiNavItem => {
    const Icon = domainIcons[id];
    const destination = links.length === 1 ? links[0] : null;
    return {
      id, label: domainLabels[id], icon: <Icon className="h-4 w-4" />,
      href: destination?.href,
      onSelect: destination ? undefined : () => setDialog(id),
      active: activeDomain === id,
    };
  });
  const priority: AdminDomain[] = focus === "academics" ? ["academics", "people", "admissions"] :
    focus === "finance" ? ["finance", "people", "operations"] :
    focus === "admissions" ? ["admissions", "people", "academics"] : ["finance", "academics", "admissions"];
  const mobileItems = (["home", ...priority] as const).flatMap(id => navItems.filter(item => item.id === id));
  const mobileNavItems = [...mobileItems, {
    id: "more", label: "More", icon: <LayoutGrid className="h-4 w-4" />,
    onSelect: () => setDialog("more"), active: activeDomain !== undefined && !mobileItems.some(item => item.id === activeDomain),
  }];
  const openSearch = () => { setSearch(""); setDialog("search"); };

  useEffect(() => {
    if (dialog !== "search") return;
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
        openSearch();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const renderResults = (links: WorkspaceSection[]) => (
    <ul className="divide-y divide-ui-border">
      {links.map(({ href, label }) => (
        <li key={href}>
          <Link href={href} aria-current={pathname === href ? "page" : undefined} className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm font-medium hover:bg-ui-surface-subtle">{label}</Link>
        </li>
      ))}
    </ul>
  );
  const keywords = search.trim().toLowerCase().split(/\s+/);
  const results = dialog === "search" ? sections.filter(section => {
    const haystack = [section.label, section.domain && domainLabels[section.domain], ...(section.searchKeywords ?? [])].join(" ").toLowerCase();
    return keywords.every(word => haystack.includes(word));
  }) : [];
  return (
    <FeaturesContext.Provider value={features}>
    <SectionsContext.Provider value={sections}>
      <AppShell
        style={style}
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
        contentClassName={activeDomain === "home" ? "mx-auto max-w-[1180px] px-3.5 pb-3 pt-4 min-[721px]:px-[25px] min-[721px]:pb-3.5 min-[721px]:pt-6" : undefined}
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
          {(sections.length > 0 || searchSchoolId) && <button type="button" ref={searchTrigger} onClick={openSearch} aria-label="Search pages and records" aria-haspopup="dialog" className={`${utilityButton} gap-2 text-xs font-[650] min-[721px]:w-[216px] min-[721px]:justify-start min-[721px]:px-2.5`}>
            <Search aria-hidden="true" className="h-4 w-4" /><span className="hidden min-[721px]:inline">Search</span><kbd aria-hidden="true" className="ml-auto hidden rounded border border-ui-border px-1 py-0.5 font-[family-name:var(--melo-font-mono)] text-[10px] min-[721px]:inline">{shortcut}</kbd>
          </button>}
          <button type="button" aria-label="Notifications" aria-haspopup="dialog" className={utilityButton} onClick={() => setDialog("notifications")}><Bell aria-hidden="true" className="h-4 w-4" /></button>
          <button type="button" aria-label={themeMode === "dark" ? "Switch to light mode" : "Switch to dark mode"} className={utilityButton} onClick={onToggleTheme}>
            {themeMode === "dark" ? <Sun aria-hidden="true" className="h-4 w-4" /> : <Moon aria-hidden="true" className="h-4 w-4" />}
          </button>
        </>}
        headerRight={accountMenu}
        status={status}
        navItems={navItems}
        mobileNavItems={mobileNavItems}
        railFooter={<div className="min-h-[57px] pb-[57px]">{branchSwitcher}</div>}
        renderLink={props => <Link {...props} />}
        overlay={dialog && <WorkspaceDialog key={dialog} title={dialog === "search" ? "Search pages and records" : dialog === "notifications" ? "Notifications" : dialog === "more" ? "More" : domainLabels[dialog]} onClose={() => setDialog(null)}>
          {dialog === "search" ? <>
            <input ref={searchInput} type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100} aria-label="Find a page or record" placeholder="Name, class or page" className="mb-3 min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface-subtle px-3 text-sm text-ui-fg" />
            {searchSchoolId ? <AdminRecordSearch search={search} schoolId={searchSchoolId} access={access} branchScopedOnly={branchScopedOnly} hasPages={results.length > 0} /> : null}
            {results.length ? <section className="mt-3"><h3 className="px-2 text-xs font-semibold text-ui-fg-muted">Pages</h3>{renderResults(results)}</section>
              : !searchSchoolId && <p role="status" className="px-2 py-3 text-sm text-ui-fg-muted">No pages match your search.</p>}
          </> : dialog === "notifications" ? notificationSchoolId
            ? <AdminNotifications schoolId={notificationSchoolId} canOpenAudit={sections.some(section => section.href === "/admin/audit")} />
            : <p className="py-2 text-sm text-ui-fg-muted">Notifications aren’t available for this account.</p>
          : dialog === "more" ? <div className="space-y-4">
            {branchSwitcher && <div className="min-[721px]:hidden">{branchSwitcher}</div>}
            {groups.map(({ id, links }) => <section key={id}><h3 className="px-2 text-xs font-semibold text-ui-fg-muted">{domainLabels[id]}</h3>{renderResults(links)}</section>)}
          </div> : renderResults(groups.find(group => group.id === dialog)?.links ?? [])}
        </WorkspaceDialog>}
      >
        {content}
      </AppShell>
    </SectionsContext.Provider>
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
