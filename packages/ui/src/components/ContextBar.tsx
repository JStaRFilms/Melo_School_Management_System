import type { ReactNode } from "react";
import type { UiEntityTab } from "../types";

export interface ContextBarProps {
  scopeLabel: string;
  selector?: ReactNode;
  tabs?: UiEntityTab[];
  actions?: ReactNode;
  renderLink?: (tab: UiEntityTab, className: string) => ReactNode;
  className?: string;
}

/**
 * Persistent entity context bar (e.g., Primary 4A · First Term) paired with
 * horizontally scrollable cross-domain tabs (Fees, Results, Attendance, Roster).
 */
export function ContextBar({
  scopeLabel,
  selector,
  tabs = [],
  actions,
  renderLink,
  className = "",
}: ContextBarProps) {
  return (
    <div
      className={[
        "min-w-0 max-w-full rounded-xl border border-ui-border bg-ui-surface",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wide text-ui-fg-muted">
            {scopeLabel}
          </span>
          {selector}
        </div>
        {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      {tabs.length > 0 ? (
        <nav
          aria-label={`${scopeLabel} views`}
          className="flex min-w-0 gap-1 overflow-x-auto border-t border-ui-border px-3"
        >
          {tabs.map((tab) => {
            const tabClass = [
              "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg",
              tab.active
                ? "border-ui-accent text-ui-fg"
                : "border-transparent text-ui-fg-muted hover:text-ui-fg",
            ].join(" ");

            if (renderLink && tab.href) {
              return <div key={tab.id}>{renderLink(tab, tabClass)}</div>;
            }

            return (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onSelect}
                aria-current={tab.active ? "page" : undefined}
                className={tabClass}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" ? (
                  <span className="rounded-full bg-ui-surface-subtle px-1.5 py-0.5 text-xs text-ui-fg-muted tabular-nums">
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
