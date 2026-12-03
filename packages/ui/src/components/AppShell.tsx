import type { ReactNode } from "react";
import { DomainNav } from "./DomainNav";
import type { UiNavItem } from "../types";

export interface AppShellProps {
  brandSlot: ReactNode;
  headerCenter?: ReactNode;
  headerRight?: ReactNode;
  navItems?: UiNavItem[];
  mobileNavItems?: UiNavItem[];
  railFooter?: ReactNode;
  /**
   * Standalone mode strips all admin sidebar & bottom-nav chrome.
   * Mandatory for isolated role shells such as `/gate` and `/ops`.
   */
  standalone?: boolean;
  onNavigate?: (item: UiNavItem) => void;
  renderLink?: (item: UiNavItem, className: string) => ReactNode;
  children: ReactNode;
}

export function AppShell({
  brandSlot,
  headerCenter,
  headerRight,
  navItems = [],
  mobileNavItems,
  railFooter,
  standalone = false,
  onNavigate,
  renderLink,
  children,
}: AppShellProps) {
  const bottomItems = (mobileNavItems ?? navItems).slice(0, 5);

  return (
    <div className="min-h-screen flex flex-col bg-ui-bg text-ui-fg">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-ui-border bg-ui-surface px-4">
        <div className="flex items-center gap-3 min-w-0 shrink-0">{brandSlot}</div>
        {headerCenter ? (
          <div className="flex-1 flex justify-center min-w-0">{headerCenter}</div>
        ) : (
          <div className="flex-1" />
        )}
        {headerRight ? (
          <div className="flex items-center gap-2 shrink-0">{headerRight}</div>
        ) : null}
      </header>

      <div className="flex flex-1 min-h-0">
        {!standalone && navItems.length > 0 ? (
          <DomainNav
            items={navItems}
            footer={railFooter}
            onNavigate={onNavigate}
            renderLink={renderLink}
          />
        ) : null}

        <main className="flex-1 min-w-0 px-4 py-5 pb-20 md:px-7 md:py-6 md:pb-8">
          <div className="mx-auto max-w-6xl space-y-5">{children}</div>
        </main>
      </div>

      {!standalone && bottomItems.length > 0 ? (
        <nav
          aria-label="Mobile workspace navigation"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-ui-border bg-ui-surface px-1 py-1.5 md:hidden"
        >
          {bottomItems.map((item) => {
            const mobileClass = [
              "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors",
              item.active ? "text-ui-accent-fg font-semibold" : "text-ui-fg-muted",
            ].join(" ");

            if (renderLink) {
              return <div key={item.id} className="flex-1">{renderLink(item, mobileClass)}</div>;
            }

            return (
              <a
                key={item.id}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                onClick={(event) => {
                  if (onNavigate) {
                    event.preventDefault();
                    onNavigate(item);
                  }
                }}
                className={mobileClass}
              >
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span className="truncate">{item.label}</span>
              </a>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
