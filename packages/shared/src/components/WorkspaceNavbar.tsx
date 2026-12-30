"use client";

import { type CSSProperties, type MouseEventHandler, type ReactNode, useState, useRef, useEffect, useMemo } from "react";
import {
  getWorkspaceDefinition,
  getAccessibleWorkspaceSections,
  isWorkspaceSectionActive,
  type WorkspaceKey,
  type WorkspaceSection,
} from "../workspace-navigation";
import { syncTenantFavicon, tenantFaviconHref } from "../tenant-favicon";
import { 
  ChevronDown,
  LogOut,
  Menu,
  X,
  Layers,
  GraduationCap,
  ClipboardCheck,
  ChevronRight,
  LayoutDashboard,
  Landmark,
  BookOpenText,
  Lock,
  Users,
  UserCheck,
  Calendar,
  CalendarRange,
  ClipboardPenLine,
  FileText,
  Sliders,
  TrendingUp,
  PlusCircle,
  SlidersHorizontal,
  Upload,
  CheckCircle2,
  BookOpen,
  FileCode,
  BadgePercent,
  CreditCard,
  Settings,
  ShieldCheck,
  Archive,
  History,
  School,
  Mail,
  Globe,
  Network,
  Hash,
} from "lucide-react";
import { DraftHeaderContext } from "../drafts/WorkspaceStatus";
import { ChangePasswordModal } from "./ChangePasswordModal";
import type { WorkspaceAccessSummary } from "../workspace-access";
import type { RequestWorkspaceDeparture } from "../workspace-route-access";
import { deriveSchoolTheme, MELO_BRAND_PALETTE, type ThemeMode } from "../theme/themeDerivation";

/* ─── Types ──────────────────────────────────────────────────── */

interface LinkRenderProps {
  href: string;
  className?: string;
  children: ReactNode;
}

export interface WorkspaceSchoolFeatures {
  familyPortal?: boolean;
  billing?: boolean;
  curriculum?: boolean;
  knowledgeLibrary?: boolean;
  admissions?: boolean;
}

export interface WorkspaceSchoolBranding {
  name: string;
  logoUrl?: string | null;
  logoUpdatedAt?: number;
  theme?: {
    primaryColor: string;
    accentColor: string;
  } | null;
  features?: WorkspaceSchoolFeatures | null;
}

export interface WorkspaceNavbarProps {
  workspace: WorkspaceKey;
  currentPath: string;
  fullBleed?: boolean;
  userName?: string | null;
  userRole?: string | null;
  accountTitle?: string;
  accountSettingsHref?: string;
  schoolBranding?: WorkspaceSchoolBranding | null;
  syncSchoolFavicon?: boolean;
  branchSwitcher?: ReactNode;
  leadershipAlerts?: ReactNode;
  connectionStatus?: ReactNode;
  themeMode?: ThemeMode;
  workspaceAccess?: WorkspaceAccessSummary;
  /** When true, navigation exposes only routes whose callers use the selected school. */
  branchScopedOnly?: boolean;
  /** Server assignment preflight for Teacher route and navigation admission. */
  teacherHasAssignments?: boolean;
  /** U3a supplies save/discard/stay; rejection or failure must not depart. */
  requestDeparture?: RequestWorkspaceDeparture;
  onNavigate?: (href: string) => void;
  onBeforeUnload?: (event: BeforeUnloadEvent) => void;
  onPopState?: (event: PopStateEvent) => void;
  onSignOut?: () => void | Promise<void>;
  onChangePassword?: (args: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => Promise<{ error?: { message?: string } | null } | void>;
  renderLink: (props: LinkRenderProps) => ReactNode;
  renderShell?: (slots: {
    brandMark: ReactNode;
    accountMenu: ReactNode;
    status: ReactNode;
    content: ReactNode;
    sections: WorkspaceSection[];
    style: CSSProperties;
    onClickCapture: MouseEventHandler<HTMLDivElement>;
  }) => ReactNode;
  children: ReactNode;
}

/* ─── Component ──────────────────────────────────────────────── */

export function WorkspaceNavbar({
  workspace,
  currentPath,
  fullBleed = false,
  userName,
  userRole,
  accountTitle,
  accountSettingsHref,
  schoolBranding,
  syncSchoolFavicon = false,
  branchSwitcher,
  leadershipAlerts,
  connectionStatus,
  themeMode = "light",
  workspaceAccess,
  branchScopedOnly = false,
  teacherHasAssignments,
  requestDeparture,
  onNavigate,
  onBeforeUnload,
  onPopState,
  onSignOut,
  onChangePassword,
  renderLink,
  renderShell,
  children,
}: WorkspaceNavbarProps) {
  const [draftHeader, setDraftHeader] = useState<HTMLDivElement | null>(null);
  const def = getWorkspaceDefinition(workspace);
  const sections = getAccessibleWorkspaceSections(workspace, { access: workspaceAccess, features: schoolBranding?.features, userRole, branchScopedOnly, teacherHasAssignments });
  const departurePending = useRef(false);
  const [departureError, setDepartureError] = useState<string | null>(null);
  const depart = async (departure: Parameters<RequestWorkspaceDeparture>[0], action: () => void | Promise<void>) => {
    if (departurePending.current) return;
    departurePending.current = true;
    setDepartureError(null);
    try {
      if (!requestDeparture || await requestDeparture(departure)) await action();
    } catch {
      setDepartureError("Could not complete departure. Your workspace is still open. Please retry.");
    } finally {
      departurePending.current = false;
    }
  };
  useEffect(() => {
    if (onBeforeUnload) window.addEventListener("beforeunload", onBeforeUnload);
    if (onPopState) window.addEventListener("popstate", onPopState);
    return () => {
      if (onBeforeUnload) window.removeEventListener("beforeunload", onBeforeUnload);
      if (onPopState) window.removeEventListener("popstate", onPopState);
    };
  }, [onBeforeUnload, onPopState]);
  const initials =
    userName?.trim().charAt(0).toUpperCase() ?? def.label.charAt(0);
  const schoolName = schoolBranding?.name?.trim() || null;
  const schoolInitials = buildSchoolInitials(schoolName ?? def.label);
  const themeTokens = useMemo(
    () => deriveSchoolTheme(
      schoolBranding?.theme?.primaryColor ?? (renderShell ? MELO_BRAND_PALETTE.pine : undefined),
      schoolBranding?.theme?.accentColor ?? (renderShell ? MELO_BRAND_PALETTE.lime : undefined),
      themeMode,
    ),
    [schoolBranding?.theme?.primaryColor, schoolBranding?.theme?.accentColor, Boolean(renderShell), themeMode],
  );
  const primaryColor = themeTokens["--school-primary"];
  const accentColor = themeTokens["--school-accent"];
  const workspaceTitle = schoolName
    ? `${schoolName} · ${def.label}`
    : `${def.label} Portal`;

  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (schoolName) document.title = `${def.label} · ${schoolName}`;
  }, [schoolName, def.label]);

  const faviconHref = syncSchoolFavicon && schoolBranding ? tenantFaviconHref(schoolBranding) : null;
  useEffect(() => {
    if (faviconHref) syncTenantFavicon(document, faviconHref);
  }, [faviconHref]);

  const isStudentPortalUser = userRole === "student";

  const groups =
    workspace === "portal"
      ? {
          overview: {
            label: "Overview",
            icon: <LayoutDashboard className="h-4 w-4" />,
            links: sections.filter((section) => section.href === "/"),
          },
          records: {
            label: "Academic Records",
            icon: <GraduationCap className="h-4 w-4" />,
            links: sections.filter((section) => ["/report-cards", "/results"].includes(section.href)),
          },
          learning: {
            label: "Learning",
            icon: <BookOpenText className="h-4 w-4" />,
            links: isStudentPortalUser
              ? sections.filter((section) => section.href === "/learning/topics")
              : [],
          },
          alerts: {
            label: "Alerts",
            icon: <ClipboardCheck className="h-4 w-4" />,
            links: sections.filter((section) => section.href === "/notifications"),
          },
          finance: {
            label: "Finance",
            icon: <Landmark className="h-4 w-4" />,
            links: sections.filter((section) => section.href === "/billing"),
          },
        }
      : workspace === "teacher"
        ? {
            overview: {
              label: "Overview",
              icon: <LayoutDashboard className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "overview"),
            },
            planning: {
              label: "Planning Studio",
              icon: <BookOpenText className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "planning"),
            },
            classroom: {
              label: "Classroom Ops",
              icon: <ClipboardCheck className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "classroom"),
            },
            enrollment: {
              label: "Enrollment",
              icon: <GraduationCap className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "enrollment"),
            },
          }
        : {
            main: {
              label: "Overview",
              icon: <LayoutDashboard className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "main"),
            },
            people: {
              label: "People & Operations",
              icon: <Users className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "people"),
            },
            academics: {
              label: "Academic & Grading",
              icon: <GraduationCap className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "academics"),
            },
            finance: {
              label: "Finance & Invoicing",
              icon: <Landmark className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "finance"),
            },
            governance: {
              label: "Governance",
              icon: <ShieldCheck className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "governance"),
            },
            settings: {
              label: "Setup & Settings",
              icon: <Settings className="h-4 w-4" />,
              links: sections.filter(section => section.legacyGroup === "settings"),
            },
          };

  const desktopNavRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLDivElement>(null);

  // Dynamic Navigation Layout Preference (default: 'grouped' aka Option 1)
  const [navLayout, setNavLayout] = useState<"grouped" | "accordion" | "domain_tabs">("grouped");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncLayout = () => {
      const saved = localStorage.getItem("melo_nav_layout");
      if (saved === "grouped" || saved === "accordion" || saved === "domain_tabs") {
        setNavLayout(saved);
      } else {
        setNavLayout("grouped");
      }
    };
    syncLayout();
    window.addEventListener("melo-nav-layout-changed", syncLayout);
    window.addEventListener("storage", syncLayout);
    return () => {
      window.removeEventListener("melo-nav-layout-changed", syncLayout);
      window.removeEventListener("storage", syncLayout);
    };
  }, []);

  const activeSection =
    sections
      .filter((section) => isWorkspaceSectionActive(section, currentPath))
      .sort((a, b) => {
        const aLength = Math.max(...a.matchers.map((matcher) => matcher.length));
        const bLength = Math.max(...b.matchers.map((matcher) => matcher.length));
        return bLength - aLength;
      })[0] ?? null;

  // Auto-expand the active section's group in accordion mode
  useEffect(() => {
    if (activeSection && navLayout === "accordion") {
      for (const [key, group] of Object.entries(groups)) {
        if (group.links.some((s: WorkspaceSection) => s.href === activeSection.href)) {
          setExpandedGroups((prev) => ({ ...prev, [key]: true }));
          break;
        }
      }
    }
  }, [activeSection?.href, navLayout]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Active domain calculation for domain_tabs mode
  const activeDomainKey = useMemo(() => {
    if (!activeSection) return Object.keys(groups)[0] ?? "";
    for (const [key, group] of Object.entries(groups)) {
      if (group.links.some((s: WorkspaceSection) => s.href === activeSection.href)) {
        return key;
      }
    }
    return Object.keys(groups)[0] ?? "";
  }, [activeSection?.href, groups]);

  const activeGroup =
    (groups as unknown as Record<string, { label: string; icon: ReactNode; links: WorkspaceSection[] }>)[activeDomainKey] ??
    Object.values(groups)[0] ?? {
      label: def.label,
      icon: <LayoutDashboard className="h-4 w-4" />,
      links: sections,
    };

  // Robust auto-scroll into view when active item changes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = setTimeout(() => {
      // 1. Desktop sidebar scroll
      if (desktopNavRef.current) {
        const activeEl = desktopNavRef.current.querySelector<HTMLElement>('[data-sidebar-active="true"]');
        if (activeEl) {
          const nav = desktopNavRef.current;
          const navRect = nav.getBoundingClientRect();
          const elRect = activeEl.getBoundingClientRect();
          if (elRect.top < navRect.top + 20 || elRect.bottom > navRect.bottom - 20) {
            activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }
      }

      // 2. Mobile drawer scroll
      if (mobileNavRef.current) {
        const activeEl = mobileNavRef.current.querySelector<HTMLElement>('[data-sidebar-active="true"]');
        if (activeEl) {
          activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [activeSection?.href, open, navLayout]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (open && menuRef.current && !menuRef.current.contains(target) &&
          toggleRef.current && !toggleRef.current.contains(target)) {
        setOpen(false);
      }
      if (profileOpen && profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, profileOpen]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    if (open) {
      document.body.style.overflow = "hidden";
    }
    return () => { document.body.style.overflow = prevOverflow; };
  }, [open]);

  useEffect(() => {
    setOpen(false);
    setProfileOpen(false);
  }, [currentPath]);

  const captureDeparture: MouseEventHandler<HTMLDivElement> = event => {
    if (!requestDeparture || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
    event.preventDefault();
    event.stopPropagation();
    void depart({ kind: "link", href: anchor.href }, () => {
      if (onNavigate && anchor.origin === window.location.origin) onNavigate(`${anchor.pathname}${anchor.search}${anchor.hash}`);
      else window.location.assign(anchor.href);
    });
  };
  const brandMark = (
    <SchoolBrandMark
      name={schoolName ?? def.label}
      logoUrl={schoolBranding?.logoUrl ?? null}
      initials={schoolInitials}
      primaryColor={primaryColor}
      firstBell={Boolean(renderShell)}
    />
  );
  const accountMenu = (
    <div className={renderShell ? "relative min-[721px]:fixed min-[721px]:bottom-4 min-[721px]:left-[15px] min-[721px]:w-[175px] min-[721px]:border-t min-[721px]:border-ui-border min-[721px]:pt-3 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:left-[10px] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:w-[44px]" : "relative"} ref={profileRef}>
      <button
        aria-label="Account menu"
        aria-expanded={profileOpen}
        onClick={() => setProfileOpen(!profileOpen)}
        className={renderShell ? "flex min-h-11 min-w-11 items-center justify-center gap-2.5 rounded-lg text-left hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg min-[721px]:w-full min-[721px]:justify-start min-[721px]:px-1 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:min-h-[44px] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:min-w-[44px] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:justify-center min-[1200px]:group-data-[sidebar-compact=true]/sidebar:px-0" : "group flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white py-1.5 pl-1.5 pr-2 transition-all hover:border-slate-300 hover:shadow-sm sm:gap-2.5 sm:pr-2.5"}
      >
        {renderShell ? <>
          <span aria-hidden="true" className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-[color:var(--melo-nav-selected)] text-[11px] font-extrabold text-ui-fg min-[721px]:h-[34px] min-[721px]:w-[34px]">
            {userName?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase() || initials}
          </span>
          <div className="hidden min-w-0 min-[721px]:block min-[1200px]:group-data-[sidebar-compact=true]/sidebar:hidden">
            <p className="truncate text-xs font-extrabold text-ui-fg">{userName || def.label}</p>
            {accountTitle && <p className="truncate text-[11px] text-ui-fg-muted">{accountTitle}</p>}
          </div>
        </> : <>
          <div className="flex h-7 w-7 items-center justify-center rounded-lg text-[10px] font-bold text-[color:var(--school-primary-contrast)] transition-colors" style={{ backgroundColor: primaryColor }}>{initials}</div>
          <div className="hidden text-left leading-none sm:block">
            <p className="text-xs font-bold text-slate-900">{userName?.split(' ')[0]}</p>
            <p className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-400">Session</p>
          </div>
          <ChevronDown className={`h-3 w-3 text-slate-400 transition-transform duration-300 ${profileOpen ? 'rotate-180' : ''}`} />
        </>}
      </button>

      {profileOpen && (
        <div className={renderShell ? "absolute right-0 top-full mt-2 w-64 rounded-xl border border-ui-border bg-ui-surface p-1.5 shadow-lg min-[721px]:bottom-full min-[721px]:left-0 min-[721px]:right-auto min-[721px]:top-auto min-[721px]:mb-2 min-[721px]:mt-0" : "absolute right-0 mt-2 w-64 origin-top-right rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5"}>
          <div className={renderShell ? "mb-1 rounded-lg bg-ui-surface-subtle px-3 py-2.5" : "mb-1 rounded-lg bg-slate-50 px-3 py-2.5"}>
            <p className={renderShell ? "text-xs font-medium text-ui-fg-muted" : "text-[10px] font-bold uppercase tracking-wider text-slate-400"}>{renderShell ? "Signed in as" : "Authenticated as"}</p>
            <p className={renderShell ? "text-sm font-bold text-ui-fg truncate mt-0.5" : "text-sm font-bold text-slate-950 truncate mt-0.5"}>{userName}</p>
            <p className={renderShell ? "text-[10px] font-medium text-ui-fg-muted mt-0.5" : "text-[10px] font-medium text-slate-500 mt-0.5"}>{accountTitle ?? userRole}</p>
          </div>
          {accountSettingsHref && renderLink({ href: accountSettingsHref, children: "Settings",
            className: "flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-ui-fg hover:bg-ui-surface-subtle" })}
          {onChangePassword && (
            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                setIsPasswordModalOpen(true);
              }}
              className={renderShell ? "flex w-full items-center gap-3 min-h-11 rounded-lg px-3 py-2 text-left text-sm font-medium text-ui-fg transition-colors hover:bg-ui-surface-subtle mb-0.5" : "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 mb-0.5"}
            >
              <Lock className={renderShell ? "h-4 w-4 text-ui-fg-muted" : "h-4 w-4 text-slate-400"} />
              Change password
            </button>
          )}
          <button
            onClick={() => void depart({ kind: "sign_out" }, () => onSignOut?.())}
            className={renderShell ? "flex w-full items-center gap-3 min-h-11 rounded-lg px-3 py-2 text-left text-sm font-medium text-status-error-fg transition-colors hover:bg-status-error-bg" : "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-bold text-rose-600 transition-colors hover:bg-rose-50"}
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
  const status = (
    <>
      {renderShell ? (
        <div data-workspace-status-slot ref={setDraftHeader} className="rc-no-print flex min-h-8 shrink-0 items-center justify-end gap-2 overflow-x-auto whitespace-nowrap border-b border-ui-border px-3.5 empty:hidden min-[721px]:px-[25px]" />
      ) : (
        <div data-workspace-status-slot className="rc-no-print flex h-8 min-h-8 max-h-8 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3 sm:px-6 lg:px-8">
          {connectionStatus}
          <div ref={setDraftHeader} className="flex min-w-0 flex-1 items-center justify-end gap-2 overflow-x-auto whitespace-nowrap" />
        </div>
      )}
      {leadershipAlerts && <div className="rc-no-print shrink-0 px-4 py-2 sm:px-6">{leadershipAlerts}</div>}
      {departureError && <p role="alert" className="px-4 py-2 text-sm text-status-error-fg">{departureError}</p>}
    </>
  );
  const content = <DraftHeaderContext.Provider value={draftHeader}>{children}</DraftHeaderContext.Provider>;
  const passwordModal = onChangePassword && (
    <ChangePasswordModal
      isOpen={isPasswordModalOpen}
      onClose={() => setIsPasswordModalOpen(false)}
      onChangePassword={onChangePassword}
    />
  );
  if (renderShell) {
    return <>
      {renderShell({ brandMark, accountMenu, status, content, sections, style: { ...themeTokens } as CSSProperties, onClickCapture: captureDeparture })}
      {passwordModal}
    </>;
  }
  return (
    <div
      onClickCapture={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
        if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
        const inMobileDrawer = Boolean(open && mobileNavRef.current?.contains(anchor));
        const isSamePage =
          anchor.origin === window.location.origin &&
          anchor.pathname === currentPath &&
          anchor.search === window.location.search &&
          anchor.hash === window.location.hash;
        if (inMobileDrawer && isSamePage) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          return;
        }
        if (!requestDeparture) {
          if (inMobileDrawer) setOpen(false);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        void depart({ kind: "link", href: anchor.href }, () => {
          if (inMobileDrawer) setOpen(false);
          if (onNavigate && anchor.origin === window.location.origin) onNavigate(`${anchor.pathname}${anchor.search}${anchor.hash}`);
          else window.location.assign(anchor.href);
        });
      }}
      className="workspace-print-root flex h-screen w-full overflow-hidden overscroll-none bg-slate-50 font-sans supports-[height:100dvh]:h-[100dvh]"
      style={{ ...themeTokens } as CSSProperties}
    >
      
      {/* ═══ DESKTOP SIDEBAR (Pinned) ═══════════════════════════ */}
      <aside className="hidden h-full w-72 flex-col border-r border-slate-200 bg-white xl:flex shrink-0 z-30">
        <div className="flex h-16 items-center gap-4 px-6 border-b border-slate-100/60">
          <SchoolBrandMark
            name={schoolName ?? def.label}
            logoUrl={schoolBranding?.logoUrl ?? null}
            initials={schoolInitials}
            primaryColor={primaryColor}
          />
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold tracking-tight text-slate-950 leading-none">
              {workspaceTitle}
            </h1>
            <p className="text-[9px] font-bold uppercase tracking-[0.1em] text-slate-400 mt-1 leading-none">
              {schoolName ? "Active school workspace" : "Academic Engine"}
            </p>
          </div>
        </div>

        <nav ref={desktopNavRef} className="flex-1 overflow-y-auto px-3.5 py-3 custom-scrollbar scroll-smooth">
          
          {/* 1. Straight Grouped List Mode (Option 1 - Default) */}
          {navLayout === "grouped" && (
            <div className="space-y-5 py-1">
              {Object.entries(groups)
                .filter(([, group]) => group.links.length > 0)
                .map(([key, group]) => (
                <div key={key} className="space-y-1">
                  <h3 className="sticky top-0 z-10 -mx-1 bg-white/95 backdrop-blur-sm px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-400">
                    {group.label}
                  </h3>
                  <div className="grid gap-0.5">
                    {group.links.map((s: WorkspaceSection) => (
                      <SidebarLink 
                        key={s.href} 
                        section={s} 
                        active={activeSection?.href === s.href} 
                        renderLink={renderLink}
                        primaryColor={primaryColor}
                        accentColor={accentColor}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 2. 2-Tier Collapsible Accordion Mode (Option 2) */}
          {navLayout === "accordion" && (
            <div className="space-y-1.5 py-1">
              {Object.entries(groups)
                .filter(([, group]) => group.links.length > 0)
                .map(([key, group]) => {
                  if (group.links.length === 1) {
                    const singleSection = group.links[0];
                    const isLinkActive = activeSection?.href === singleSection.href;
                    return (
                      <SidebarLink
                        key={singleSection.href}
                        section={singleSection}
                        active={isLinkActive}
                        renderLink={renderLink}
                        primaryColor={primaryColor}
                        accentColor={accentColor}
                      />
                    );
                  }

                  const isGroupExpanded = expandedGroups[key] ?? false;
                  const isGroupActive = group.links.some((s: WorkspaceSection) => s.href === activeSection?.href);

                  return (
                    <div key={key} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => toggleGroup(key)}
                        className={`w-full flex items-center justify-between rounded-xl px-3.5 py-2.5 text-[13px] font-bold transition-all duration-150 group cursor-pointer ${
                          isGroupActive
                            ? "bg-slate-100/90 text-slate-950 font-extrabold"
                            : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            style={isGroupActive && accentColor ? { color: accentColor } : undefined}
                            className={`transition-colors ${isGroupActive ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`}
                          >
                            {group.icon}
                          </span>
                          <span className="truncate">{group.label}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/60 text-slate-500">
                            {group.links.length}
                          </span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${
                              isGroupExpanded ? "rotate-180 text-slate-700" : ""
                            }`}
                          />
                        </div>
                      </button>

                      {isGroupExpanded && (
                        <div className="ml-5 pl-2.5 border-l-2 border-slate-100 space-y-0.5 animate-in fade-in slide-in-from-top-1 duration-150">
                          {group.links.map((s: WorkspaceSection) => (
                            <SidebarLink
                              key={s.href}
                              section={s}
                              active={activeSection?.href === s.href}
                              renderLink={renderLink}
                              isNested
                              primaryColor={primaryColor}
                              accentColor={accentColor}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}

          {/* 3. Top Domain Switcher Mode (Option 3) */}
          {navLayout === "domain_tabs" && (
            <div className="space-y-4 py-1">
              <div className="px-3.5 py-3 rounded-xl bg-slate-50 border border-slate-200/60 flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    style={{ backgroundColor: `${primaryColor}15`, color: primaryColor }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/60 shrink-0"
                  >
                    {activeGroup.icon}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-black text-slate-950 truncate uppercase tracking-wider">
                      {activeGroup.label}
                    </h3>
                    <p className="text-[10px] font-bold text-slate-400">
                      {activeGroup.links.length} {activeGroup.links.length === 1 ? "section" : "sections"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                {activeGroup.links.map((s: WorkspaceSection) => (
                  <SidebarLink
                    key={s.href}
                    section={s}
                    active={activeSection?.href === s.href}
                    renderLink={renderLink}
                    primaryColor={primaryColor}
                    accentColor={accentColor}
                  />
                ))}
              </div>
            </div>
          )}

        </nav>

      </aside>

      {/* ═══ RIGHT SIDE (Header + Main) ════════════════════════ */}
      <div className="workspace-print-pane flex flex-col flex-1 min-w-0 min-h-0 h-full relative">
        
        {/* ── TOP HEADER (Pinned — flex sibling of the scroll area, never scrolls away) ── */}
        <header className="rc-no-print sticky top-0 z-40 flex h-14 w-full shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur-md sm:h-16 sm:gap-4 sm:px-6 lg:px-8">
          
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
            <div className="xl:hidden">
              <SchoolBrandMark
                name={schoolName ?? def.label}
                logoUrl={schoolBranding?.logoUrl ?? null}
                initials={schoolInitials}
                primaryColor={primaryColor}
              />
            </div>
            <div className="flex items-center gap-2 overflow-hidden">
               <span className="hidden text-[10px] font-bold uppercase tracking-[0.15em] text-slate-400 sm:block">
                {def.label}
              </span>
              <ChevronRight className="hidden h-3 w-3 text-slate-300 sm:block" />
              <h2 className="truncate font-display text-sm font-bold tracking-tight text-slate-950 xl:text-base">
                {activeSection?.label ?? "Dashboard"}
              </h2>
              {schoolName && (
                <span className="hidden truncate text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 md:block">
                  {schoolName}
                </span>
              )}
            </div>

          </div>

          {/* ── TOP DOMAIN SWITCHER TABS (Rendered only when navLayout === 'domain_tabs') ── */}
          {navLayout === "domain_tabs" && (
            <div className="hidden md:flex items-center gap-1 p-1 bg-slate-100/90 rounded-xl border border-slate-200/60 shadow-2xs">
              {Object.entries(groups)
                .filter(([, group]) => group.links.length > 0)
                .map(([key, group]) => {
                  const isDomainActive = key === activeDomainKey;
                  const targetHref = group.links[0]?.href ?? "#";
                  return renderLink({
                    href: targetHref,
                    children: (
                      <span
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          isDomainActive
                            ? "bg-white text-slate-950 shadow-xs border border-slate-200/80 font-extrabold"
                            : "text-slate-500 hover:text-slate-900 hover:bg-slate-200/50"
                        }`}
                      >
                        <span className={isDomainActive ? "text-indigo-600" : "text-slate-400"}>
                          {group.icon}
                        </span>
                        {group.label}
                      </span>
                    ),
                  });
                })}
            </div>
          )}

          <div className="flex items-center gap-3">
            {branchSwitcher}
            {accountMenu}

            <button
              ref={toggleRef}
              aria-label="Open navigation"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50 active:scale-95 xl:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </header>

        
        {status}

        {/* ── MAIN SCROLL AREA (the only scroller — header stays pinned above it) ── */}
        <main
          className={`workspace-print-scroll relative min-h-0 w-full flex-1 overscroll-contain custom-scrollbar scrollbar-hide [overflow-anchor:none] ${
            fullBleed
              ? "h-full overflow-y-auto"
              : "overflow-y-auto overflow-x-hidden px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 sm:p-6 lg:p-8"
          }`}
        >
          <div className={`workspace-print-content ${fullBleed ? "w-full min-h-full lg:h-full lg:min-h-0" : "mx-auto max-w-[1600px]"}`}>
            {content}
          </div>
        </main>

        {/* ═══ MOBILE DRAWER ═══════════════════════════════════ */}
        {open && (
          <div className="fixed inset-0 z-[100] flex flex-col bg-white xl:hidden transition-all duration-300 animate-in fade-in slide-in-from-right-5">
            <div className="flex h-16 shrink-0 items-center justify-between px-4 border-b border-slate-100">
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                  <SchoolBrandMark
                    name={schoolName ?? def.label}
                    logoUrl={schoolBranding?.logoUrl ?? null}
                    initials={schoolInitials}
                    primaryColor={primaryColor}
                  />
                  <span className="truncate font-display text-sm font-bold text-slate-950">
                    {schoolName ?? "Navigation"}
                  </span>
               </div>
               <button
                  aria-label="Close navigation"
                  onClick={() => setOpen(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-950"
               >
                  <X className="h-5 w-5" />
               </button>
            </div>

            <div ref={mobileNavRef} data-workspace-mobile-nav="true" className="flex-1 overflow-y-auto px-4 py-6 scrollbar-hide pb-32 scroll-smooth">
              <div className="mb-8 flex items-center gap-4 px-2">
                <div
                  className="flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold text-[color:var(--school-accent-contrast)] shadow-xl shadow-slate-950/20"
                  style={{ backgroundColor: accentColor }}
                >
                  {initials}
                </div>
                <div>
                  <p className="text-lg font-bold tracking-tight text-slate-950">{userName}</p>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{userRole}</p>
                </div>
              </div>

              {/* Mobile Domain Tabs for domain_tabs mode */}
              {navLayout === "domain_tabs" && (
                <div className="mb-5 flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-hide">
                  {Object.entries(groups)
                    .filter(([, group]) => group.links.length > 0)
                    .map(([key, group]) => {
                      const isDomainActive = key === activeDomainKey;
                      const targetHref = group.links[0]?.href ?? "#";
                      return renderLink({
                        href: targetHref,
                        children: (
                          <span
                            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                              isDomainActive
                                ? "bg-slate-950 text-white shadow-xs"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                          >
                            {group.icon}
                            {group.label}
                          </span>
                        ),
                      });
                    })}
                </div>
              )}

              {/* Mobile Straight Grouped List */}
              {navLayout === "grouped" && (
                <div className="space-y-8">
                  {Object.entries(groups)
                    .filter(([, group]) => group.links.length > 0)
                    .map(([key, group]) => (
                    <div key={key} className="space-y-3">
                      <h3 className="px-2 text-[10px] font-bold uppercase tracking-[0.15em] text-slate-400">{group.label}</h3>
                      <div className="grid gap-1">
                        {group.links.map((s: WorkspaceSection) => (
                           <MobileLink 
                              key={s.href} 
                              section={s} 
                              active={activeSection?.href === s.href} 
                              renderLink={renderLink}
                              primaryColor={primaryColor}
                              accentColor={accentColor}
                            />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Mobile Accordion Mode */}
              {navLayout === "accordion" && (
                <div className="space-y-2">
                  {Object.entries(groups)
                    .filter(([, group]) => group.links.length > 0)
                    .map(([key, group]) => {
                      if (group.links.length === 1) {
                        const singleSection = group.links[0];
                        const isLinkActive = activeSection?.href === singleSection.href;
                        return (
                          <MobileLink
                            key={singleSection.href}
                            section={singleSection}
                            active={isLinkActive}
                            renderLink={renderLink}
                            primaryColor={primaryColor}
                            accentColor={accentColor}
                          />
                        );
                      }

                      const isGroupExpanded = expandedGroups[key] ?? false;
                      const isGroupActive = group.links.some((s: WorkspaceSection) => s.href === activeSection?.href);

                      return (
                        <div key={key} className="space-y-1">
                          <button
                            type="button"
                            onClick={() => toggleGroup(key)}
                            className={`w-full flex items-center justify-between rounded-xl px-4 py-3 text-sm font-bold transition-all ${
                              isGroupActive ? "bg-slate-100 text-slate-950 font-extrabold" : "text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                style={isGroupActive && accentColor ? { color: accentColor } : undefined}
                                className={`transition-colors ${isGroupActive ? "text-indigo-600" : "text-slate-400"}`}
                              >
                                {group.icon}
                              </span>
                              <span className="truncate">{group.label}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/60 text-slate-500">
                                {group.links.length}
                              </span>
                              <ChevronDown
                                className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${
                                  isGroupExpanded ? "rotate-180 text-slate-700" : ""
                                }`}
                              />
                            </div>
                          </button>

                          {isGroupExpanded && (
                            <div className="ml-5 pl-2.5 border-l-2 border-slate-100 space-y-1">
                              {group.links.map((s: WorkspaceSection) => (
                                <MobileLink
                                  key={s.href}
                                  section={s}
                                  active={activeSection?.href === s.href}
                                  renderLink={renderLink}
                                  isNested
                                  primaryColor={primaryColor}
                                  accentColor={accentColor}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}

              {/* Mobile Domain Tabs Focused Links */}
              {navLayout === "domain_tabs" && (
                <div className="space-y-1.5">
                  {activeGroup.links.map((s: WorkspaceSection) => (
                    <MobileLink
                      key={s.href}
                      section={s}
                      active={activeSection?.href === s.href}
                      renderLink={renderLink}
                      primaryColor={primaryColor}
                      accentColor={accentColor}
                    />
                  ))}
                </div>
              )}

            </div>

            <div className="absolute bottom-0 left-0 right-0 border-t border-slate-100 bg-white/95 p-4 backdrop-blur-md space-y-2">
              {onChangePassword && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setIsPasswordModalOpen(true);
                  }}
                  className="flex w-full items-center justify-center gap-2.5 rounded-2xl border border-slate-200 bg-white py-3 text-xs font-bold text-slate-700 shadow-sm"
                >
                  <Lock className="h-4 w-4 text-slate-400" />
                  Change password
                </button>
              )}
              <button
                onClick={() => void depart({ kind: "sign_out" }, () => onSignOut?.())}
                className="flex w-full items-center justify-center gap-3 rounded-2xl bg-slate-950 py-3.5 text-sm font-bold text-white shadow-lg shadow-slate-950/20"
              >
                <LogOut className="h-4 w-4" />
                Sign out secure session
              </button>
            </div>
          </div>
        )}

        {passwordModal}
      </div>
    </div>
  );
}

function buildSchoolInitials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "SCH";
}

function SchoolBrandMark({
  name,
  logoUrl,
  initials,
  primaryColor,
  firstBell = false,
}: {
  name: string;
  logoUrl: string | null;
  initials: string;
  primaryColor: string;
  firstBell?: boolean;
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  if (logoUrl && !logoFailed) {
    return (
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border ${firstBell ? "border-ui-border bg-ui-surface" : "border-slate-200 bg-white shadow-sm"}`}>
        <img
          src={logoUrl}
          alt={`${name} logo`}
          loading="lazy"
          onError={() => setLogoFailed(true)}
          className="h-full w-full object-contain p-1"
        />
      </div>
    );
  }

  if (firstBell) return (
    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[color:var(--melo-hero)] text-[color:var(--melo-lime)]">
      <School className="h-[18px] w-[18px]" />
    </span>
  );
  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-[color:var(--school-primary-contrast)] shadow-lg shadow-slate-950/20"
      style={{ backgroundColor: primaryColor }}
      aria-label={name}
    >
      {initials}
    </div>
  );
}

function getSectionIcon(href: string) {
  switch (href) {
    case "/":
    case "/admin/dashboard":
      return <LayoutDashboard className="h-4 w-4 shrink-0" />;
    case "/academic/students":
      return <Users className="h-4 w-4 shrink-0" />;
    case "/students/import":
    case "/academic/students/import":
      return <Upload className="h-4 w-4 shrink-0" />;
    case "/academic/teachers":
      return <UserCheck className="h-4 w-4 shrink-0" />;
    case "/academic/events":
      return <Calendar className="h-4 w-4 shrink-0" />;
    case "/admin/admissions":
      return <ClipboardCheck className="h-4 w-4 shrink-0" />;
    case "/assessments/results/entry":
    case "/assessments/exams/entry":
      return <ClipboardPenLine className="h-4 w-4 shrink-0" />;
    case "/assessments/report-card-extras":
    case "/assessments/report-card-workbench":
    case "/report-cards":
      return <FileText className="h-4 w-4 shrink-0" />;
    case "/assessments/setup/exam-recording":
      return <Sliders className="h-4 w-4 shrink-0" />;
    case "/assessments/setup/grading-bands":
      return <TrendingUp className="h-4 w-4 shrink-0" />;
    case "/assessments/setup/report-card-bundles":
      return <PlusCircle className="h-4 w-4 shrink-0" />;
    case "/assessments/report-cards/manual-adjustments":
      return <SlidersHorizontal className="h-4 w-4 shrink-0" />;
    case "/academic/knowledge/library":
    case "/planning/library":
      return <BookOpen className="h-4 w-4 shrink-0" />;
    case "/academic/knowledge/curriculum-import":
      return <Upload className="h-4 w-4 shrink-0" />;
    case "/academic/knowledge/curriculum-readiness":
      return <CheckCircle2 className="h-4 w-4 shrink-0" />;
    case "/academic/knowledge/templates":
    case "/planning":
      return <FileCode className="h-4 w-4 shrink-0" />;
    case "/academic/knowledge/assessment-profiles":
      return <BadgePercent className="h-4 w-4 shrink-0" />;
    case "/billing":
      return <CreditCard className="h-4 w-4 shrink-0" />;
    case "/academic/sessions":
      return <CalendarRange className="h-4 w-4 shrink-0" />;
    case "/academic/classes":
    case "/enrollment/subjects":
      return <GraduationCap className="h-4 w-4 shrink-0" />;
    case "/academic/subjects":
    case "/learning/topics":
      return <BookOpenText className="h-4 w-4 shrink-0" />;
    case "/admin/communications":
    case "/admin/settings/email-domains":
      return <Mail className="h-4 w-4 shrink-0" />;
    case "/admin/settings":
      return <Settings className="h-4 w-4 shrink-0" />;
    case "/admin/settings/site":
      return <Globe className="h-4 w-4 shrink-0" />;
    case "/admin/settings/group-defaults":
      return <Network className="h-4 w-4 shrink-0" />;
    case "/admin/settings/admission-numbering":
      return <Hash className="h-4 w-4 shrink-0" />;
    case "/admin":
      return <ShieldCheck className="h-4 w-4 shrink-0" />;
    case "/academic/archived-records":
      return <Archive className="h-4 w-4 shrink-0" />;
    case "/assessments/report-cards/backfill":
    case "/results":
      return <History className="h-4 w-4 shrink-0" />;
    case "/notifications":
      return <ClipboardCheck className="h-4 w-4 shrink-0" />;
    default:
      return <ChevronRight className="h-4 w-4 shrink-0" />;
  }
}

function SidebarLink({
  section,
  active,
  renderLink,
  isNested = false,
  primaryColor,
  accentColor,
}: {
  section: WorkspaceSection;
  active: boolean;
  renderLink: WorkspaceNavbarProps["renderLink"];
  isNested?: boolean;
  primaryColor?: string;
  accentColor?: string;
}) {
  return renderLink({
    href: section.href,
    children: (
      <span
        data-sidebar-active={active ? "true" : undefined}
        style={active && primaryColor ? { backgroundColor: primaryColor } : undefined}
        className={`flex items-center justify-between rounded-xl transition-all duration-150 group ${
          isNested ? "px-3 py-2 text-[12.5px]" : "px-3.5 py-2.5 text-[13px]"
        } font-bold ${
          active 
            ? "text-[color:var(--school-primary-contrast)] shadow-sm"
            : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-950"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            style={active && accentColor ? { color: accentColor } : undefined}
            className={`transition-colors ${active ? "text-blue-300" : "text-slate-400 group-hover:text-slate-700"}`}
          >
            {getSectionIcon(section.href)}
          </span>
          <span className="truncate">{section.label}</span>
        </div>
        <ChevronRight
          style={active && accentColor ? { color: accentColor } : undefined}
          className={`h-3.5 w-3.5 shrink-0 transition-all ${
            active ? "opacity-100" : "text-slate-300 opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5"
          }`}
        />
      </span>
    ),
  });
}

function MobileLink({
  section,
  active,
  renderLink,
  isNested = false,
  primaryColor,
  accentColor,
}: {
  section: WorkspaceSection;
  active: boolean;
  renderLink: WorkspaceNavbarProps["renderLink"];
  isNested?: boolean;
  primaryColor?: string;
  accentColor?: string;
}) {
  return renderLink({
    href: section.href,
    children: (
      <span
        data-sidebar-active={active ? "true" : undefined}
        style={active && primaryColor ? { backgroundColor: primaryColor } : undefined}
        className={`flex items-center justify-between rounded-xl transition-all ${
          isNested ? "px-3.5 py-2.5 text-[13px]" : "px-4 py-3.5 text-sm"
        } font-bold ${
          active 
            ? "text-[color:var(--school-primary-contrast)] shadow-lg shadow-slate-950/10"
            : "text-slate-600 hover:bg-slate-50"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            style={active && accentColor ? { color: accentColor } : undefined}
            className={`transition-colors ${active ? "text-blue-300" : "text-slate-400"}`}
          >
            {getSectionIcon(section.href)}
          </span>
          <span className="truncate">{section.label}</span>
        </div>
        {active && (
          <div
            className="h-1.5 w-1.5 rounded-full shadow-xs"
            style={{ backgroundColor: accentColor || "#60a5fa" }}
          />
        )}
      </span>
    ),
  });
}
