import type { ReactNode } from "react";
import type { UiNavItem } from "../types";

export interface DomainNavProps {
  items: UiNavItem[];
  footer?: ReactNode;
  onNavigate?: (item: UiNavItem) => void;
  renderLink?: (item: UiNavItem, className: string) => ReactNode;
  className?: string;
}

/**
 * Purely presentational RBAC-filtered domain rail.
 * Per ADMIN_IA_CONTRACT: top-level rail stays bounded to Home + up to 5 stable domains.
 */
export function DomainNav({
  items,
  footer,
  onNavigate,
  renderLink,
  className = "",
}: DomainNavProps) {
  return (
    <aside
      aria-label="Primary workspace navigation"
      className={[
        "hidden md:flex md:w-60 md:shrink-0 md:flex-col border-r border-ui-border bg-ui-surface",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
        {items.map((item) => {
          const itemClass = [
            "flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
            item.active
              ? "bg-ui-surface-subtle text-ui-fg font-semibold shadow-[inset_3px_0_0_var(--school-primary,var(--melo-brand-primary))]"
              : "text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg",
          ].join(" ");

          if (renderLink) {
            return <div key={item.id}>{renderLink(item, itemClass)}</div>;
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
              className={itemClass}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.badgeCount === "number" && item.badgeCount > 0 ? (
                <span className="rounded-full bg-ui-surface px-2 py-0.5 text-xs text-ui-fg-muted border border-ui-border tabular-nums">
                  {item.badgeCount}
                </span>
              ) : null}
            </a>
          );
        })}
      </nav>
      {footer ? (
        <div className="border-t border-ui-border p-3 text-xs text-ui-fg-muted">
          {footer}
        </div>
      ) : null}
    </aside>
  );
}
