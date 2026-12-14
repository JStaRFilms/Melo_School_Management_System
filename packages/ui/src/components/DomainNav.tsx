"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import type { UiNavItem } from "../types";

export type NavLinkRenderer = (props: {
  href: string;
  className: string;
  children: ReactNode;
  "aria-current"?: "page";
}) => ReactNode;

interface NavControlProps {
  item: UiNavItem;
  mobile?: boolean;
  compact?: boolean;
  onNavigate?: (item: UiNavItem) => void;
  renderLink?: NavLinkRenderer;
}

export function NavControl({ item, mobile, compact, onNavigate, renderLink }: NavControlProps) {
  const className = [
    "flex min-h-11 w-full items-center rounded-lg font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg",
    mobile ? "min-h-14 flex-col justify-center gap-1 px-[3px] text-[10px]" : "gap-2.5 px-3 text-[13px]",
    item.active
      ? `${mobile ? "" : "bg-[color:var(--melo-nav-selected)]"} text-ui-fg`
      : "text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg",
    compact && "min-[1200px]:min-h-[44px] min-[1200px]:justify-center min-[1200px]:px-0 min-[1200px]:focus-visible:outline-offset-[-2px] min-[1200px]:[&_svg]:size-[18px]",
    compact && item.active && "min-[1200px]:shadow-[inset_3px_0_var(--school-primary-foreground,var(--melo-brand-primary))]",
  ].filter(Boolean).join(" ");
  const content = <>
    {item.icon && <span aria-hidden="true" className={[
      "grid shrink-0 place-items-center",
      mobile ? "h-[26px] w-11 rounded-full" : "",
      item.active ? "text-ui-accent-fg" : "",
      mobile && item.active ? "bg-[color:var(--melo-nav-selected)]" : "",
    ].join(" ")}>{item.icon}</span>}
    <span className={`min-w-0 truncate ${compact ? "min-[1200px]:sr-only" : ""}`}>{item.label}</span>
    {!mobile && typeof item.badgeCount === "number" && item.badgeCount > 0 && (
      <span className={`ml-auto rounded-full bg-ui-surface-subtle px-2 text-xs tabular-nums ${compact ? "min-[1200px]:sr-only" : ""}`}>{item.badgeCount}</span>
    )}
  </>;

  const { onSelect } = item;
  if (onSelect) {
    return <button type="button" className={className} aria-haspopup="dialog" aria-current={item.active ? "true" : undefined} onClick={compact ? event => {
      // A native dialog restores focus to the previously focused element, even on pointer activation.
      if (window.matchMedia("(min-width: 1200px)").matches) event.currentTarget.focus({ preventScroll: true });
      onSelect();
    } : onSelect}>{content}</button>;
  }
  if (!item.href) return null;
  const props = { href: item.href, className, children: content, "aria-current": item.active ? "page" as const : undefined };
  return renderLink ? renderLink(props) : (
    <a {...props} onClick={event => {
      if (onNavigate && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        onNavigate(item);
      }
    }} />
  );
}

export interface DomainNavProps extends Pick<NavControlProps, "onNavigate" | "renderLink"> {
  items: UiNavItem[];
  brand?: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Opt in to a wide-desktop icon rail. Supply icons on the navigation items. */
  sidebar?: { collapsed: boolean; onToggle: () => void };
}

export function DomainNav({ items, brand, footer, onNavigate, renderLink, className = "", sidebar }: DomainNavProps) {
  const navId = useId();
  const compact = sidebar?.collapsed ?? false;
  const toggleLabel = compact ? "Expand sidebar" : "Collapse sidebar";
  return (
    <aside className={`rc-no-print hidden w-[205px] shrink-0 flex-col gap-[19px] px-[15px] pb-4 pt-[23px] min-[721px]:flex ${compact ? "min-[1200px]:w-[64px] min-[1200px]:px-[10px]" : ""} ${className}`}>
      {brand}
      {sidebar && <div className="-mb-[7px] -mt-1.5 hidden min-[1200px]:block">
        <RailLabel label={toggleLabel} compact={compact}>
          <button type="button" aria-controls={navId} aria-expanded={!compact} onClick={sidebar.onToggle} className={`flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-ui-border bg-ui-surface text-xs font-bold text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg ${compact ? "justify-center" : "px-2.5"}`}>
            <svg aria-hidden="true" className={compact ? "size-[19px]" : "size-4"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d={compact ? "M9 3v18m5-12 3 3-3 3" : "M9 3v18m8-12-3 3 3 3"} />
            </svg>
            <span className={compact ? "sr-only" : undefined}>{toggleLabel}</span>
          </button>
        </RailLabel>
      </div>}
      <nav id={sidebar ? navId : undefined} aria-label="Primary workspace navigation" className="flex-1 space-y-[3px] overflow-y-auto">
        <p className={`mb-2 pl-3 font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] text-ui-fg-muted ${compact ? "min-[1200px]:hidden" : ""}`}>Workspace</p>
        {items.map(item => sidebar ? (
          <RailLabel key={item.id} label={item.label} compact={compact}>
            <NavControl item={item} compact={compact} onNavigate={onNavigate} renderLink={renderLink} />
          </RailLabel>
        ) : <NavControl key={item.id} item={item} onNavigate={onNavigate} renderLink={renderLink} />)}
      </nav>
      {footer}
    </aside>
  );
}

function RailLabel({ label, compact, children }: { label: string; compact: boolean; children: ReactNode }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const shown = compact && (hovered || focused);

  useEffect(() => {
    if (!shown) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setHovered(false);
        setFocused(false);
      }
    }
    // Hovered labels must also be dismissible when focus is elsewhere.
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [shown]);

  return (
    <div className="flex items-center" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={event => setFocused(event.target.matches(":focus-visible"))} onBlur={() => setFocused(false)}>
      {children}
      {shown && (
        // Fixed placement keeps the label outside the scrolling nav. The padding bridges the hover gap.
        <span aria-hidden="true" className="fixed left-[54px] z-50 hidden pl-3 min-[1200px]:block">
          <span className="block whitespace-nowrap rounded-lg border border-ui-border bg-ui-surface px-2.5 py-2 text-[11px] font-bold text-ui-fg shadow-lg">{label}</span>
        </span>
      )}
    </div>
  );
}
