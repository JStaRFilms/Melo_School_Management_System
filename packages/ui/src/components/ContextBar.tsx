import type { ReactNode } from "react";
import type { UiEntityTab } from "../types";

export interface ContextBarProps {
  scopeLabel: string;
  selector?: ReactNode;
  tabs?: UiEntityTab[];
  actions?: ReactNode;
  renderLink?: (tab: UiEntityTab, className: string) => ReactNode;
  className?: string;
  tabsOnly?: boolean;
}

/**
 * Persistent entity context bar (e.g., Primary 4A · First Term) paired with
 * a consistent cross-domain shortcut strip. Hide the context header only when the page already supplies it.
 */
export function ContextBar({
  scopeLabel,
  selector,
  tabs = [],
  actions,
  renderLink,
  className = "",
  tabsOnly = false,
}: ContextBarProps) {
  return (
    <div className={`min-w-0 max-w-full ${className}`}>
      {!tabsOnly && <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-1.5">
        <div className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-wide text-ui-fg-muted">
            {scopeLabel}
          </span>
          {selector}
        </div>
        {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>}

      {tabs.length > 0 ? (
        <nav
          aria-label={`${scopeLabel} views`}
          className={renderLink
            ? "flex min-w-0 flex-wrap items-center gap-x-3 border-b border-ui-border"
            : "flex min-w-0 gap-1 overflow-x-auto border-t border-ui-border px-3"}
        >
          {tabs.map((tab) => {
            const tabClass = [
              "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg",
              "px-1.5 text-xs",
              tab.active
                ? "border-ui-accent text-ui-fg"
                : "border-transparent text-ui-fg-muted hover:text-ui-fg",
            ].join(" ");

            if (renderLink && tab.href) {
              return <div key={tab.id} className={!tab.active ? "hidden min-[721px]:block" : undefined}>{renderLink(tab, tabClass)}</div>;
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
          {renderLink && tabs.some(tab => !tab.active && tab.href) && (
            <details className="relative z-10 ml-auto min-[721px]:hidden">
              <summary className="flex min-h-11 cursor-pointer list-none items-center px-1.5 text-xs font-bold text-ui-fg-muted">Go to <span aria-hidden="true" className="ml-1">⌄</span></summary>
              <div className="absolute right-0 top-full grid min-w-36 rounded-xl border border-ui-border bg-ui-surface p-1 shadow-lg">
                {tabs.filter(tab => !tab.active && tab.href).map(tab => <div key={tab.id}>{renderLink(tab, "flex min-h-11 items-center rounded-lg px-3 text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle")}</div>)}
              </div>
            </details>
          )}
        </nav>
      ) : null}
    </div>
  );
}
