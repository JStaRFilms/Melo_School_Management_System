"use client";

import { useEffect, useRef, type CSSProperties, type MouseEventHandler, type ReactNode } from "react";
import { DomainNav, NavControl, type DomainNavProps, type NavLinkRenderer } from "./DomainNav";
import type { UiNavItem } from "../types";

export interface AppShellProps {
  brandSlot: ReactNode;
  headerCenter?: ReactNode;
  headerRight?: ReactNode;
  headerTitle?: ReactNode;
  compactHeaderContext?: ReactNode;
  status?: ReactNode;
  overlay?: ReactNode;
  navItems?: UiNavItem[];
  mobileNavItems?: UiNavItem[];
  railFooter?: ReactNode;
  sidebar?: DomainNavProps["sidebar"];
  standalone?: boolean;
  dark?: boolean;
  fullBleed?: boolean;
  contentClassName?: string;
  scrollResetKey?: string;
  style?: CSSProperties;
  onClickCapture?: MouseEventHandler<HTMLDivElement>;
  onNavigate?: (item: UiNavItem) => void;
  renderLink?: NavLinkRenderer;
  children: ReactNode;
}

export function AppShell({
  brandSlot,
  headerTitle,
  compactHeaderContext,
  headerCenter,
  headerRight,
  status,
  overlay,
  navItems = [],
  mobileNavItems = navItems,
  railFooter,
  sidebar,
  standalone = false,
  dark = false,
  fullBleed = false,
  contentClassName = fullBleed ? "w-full" : "mx-auto max-w-[1600px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10",
  scrollResetKey,
  style,
  onClickCapture,
  onNavigate,
  renderLink,
  children,
}: AppShellProps) {
  const bottomItems = standalone ? [] : mobileNavItems.slice(0, 5);
  const desktopSidebar = standalone ? undefined : sidebar;
  const mainRef = useRef<HTMLElement>(null);
  const lastScrollResetKey = useRef(scrollResetKey);

  useEffect(() => {
    if (scrollResetKey === undefined || scrollResetKey === lastScrollResetKey.current) {
      return;
    }
    lastScrollResetKey.current = scrollResetKey;
    if (typeof window !== "undefined" && window.location.hash) {
      return;
    }
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [scrollResetKey]);

  return (
    <div style={style} onClickCapture={onClickCapture} data-sidebar-compact={desktopSidebar?.collapsed} className={`melo-first-bell workspace-print-root flex h-screen w-full overflow-hidden bg-ui-bg font-[family-name:var(--melo-font-ui)] text-ui-fg supports-[height:100dvh]:h-[100dvh] ${desktopSidebar ? "group/sidebar" : ""} ${dark ? "dark" : ""}`}>
      {!standalone && (
        <DomainNav brand={brandSlot} items={navItems} footer={railFooter} sidebar={desktopSidebar} onNavigate={onNavigate} renderLink={renderLink} />
      )}
      <div className="workspace-print-pane flex min-h-0 min-w-0 flex-1 flex-col bg-ui-bg min-[721px]:my-2.5 min-[721px]:mr-2.5 min-[721px]:rounded-2xl min-[721px]:border min-[721px]:border-ui-border min-[721px]:bg-ui-surface">
        <header className="rc-no-print relative z-40 flex min-h-[62px] shrink-0 items-center gap-1.5 border-b border-ui-border px-3.5 min-[721px]:min-h-[58px] min-[721px]:gap-2.5 min-[721px]:px-[25px]">
          <div className={standalone ? "min-w-0" : "min-w-0 min-[721px]:hidden"}>{brandSlot}</div>
          {!standalone && <div className="hidden min-w-0 truncate text-sm font-extrabold min-[721px]:block">{headerTitle}</div>}
          {desktopSidebar?.collapsed && compactHeaderContext && (
            <div className="hidden min-w-0 truncate border-l border-ui-border pl-3 text-[11px] font-semibold text-ui-fg-muted min-[1200px]:block">{compactHeaderContext}</div>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1 min-[721px]:gap-2">{headerCenter}{headerRight}</div>
        </header>
        {status}
        <main ref={mainRef} className="workspace-print-scroll relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable] print:[scrollbar-gutter:auto]">
          <div className={`workspace-print-content ${contentClassName}${fullBleed ? " min-h-full lg:h-full lg:min-h-0" : ""}`}>
            {children}
          </div>
        </main>
        {bottomItems.length > 0 && (
          <nav aria-label="Mobile workspace navigation" className="rc-no-print flex shrink-0 items-stretch gap-px border-t border-ui-border bg-ui-surface px-[7px] pt-1 pb-[max(7px,env(safe-area-inset-bottom))] min-[721px]:hidden">
            {bottomItems.map(item => (
              <div key={item.id} className="min-w-0 flex-1">
                <NavControl item={item} mobile onNavigate={onNavigate} renderLink={renderLink} />
              </div>
            ))}
          </nav>
        )}
      </div>
      {overlay}
    </div>
  );
}
