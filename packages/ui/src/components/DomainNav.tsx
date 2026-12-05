import type { ReactNode } from "react";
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
  onNavigate?: (item: UiNavItem) => void;
  renderLink?: NavLinkRenderer;
}

export function NavControl({ item, mobile, onNavigate, renderLink }: NavControlProps) {
  const className = [
    "flex min-h-11 w-full items-center rounded-lg font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg",
    mobile ? "min-h-14 flex-col justify-center gap-1 px-[3px] text-[10px]" : "gap-2.5 px-3 text-[13px]",
    item.active
      ? `${mobile ? "" : "bg-[color:var(--melo-nav-selected)]"} text-ui-fg`
      : "text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg",
  ].join(" ");
  const content = <>
    {item.icon && <span aria-hidden="true" className={[
      "grid shrink-0 place-items-center",
      mobile ? "h-[26px] w-11 rounded-full" : "",
      item.active ? "text-ui-accent-fg" : "",
      mobile && item.active ? "bg-[color:var(--melo-nav-selected)]" : "",
    ].join(" ")}>{item.icon}</span>}
    <span className="min-w-0 truncate">{item.label}</span>
    {!mobile && typeof item.badgeCount === "number" && item.badgeCount > 0 && (
      <span className="ml-auto rounded-full bg-ui-surface-subtle px-2 text-xs tabular-nums">{item.badgeCount}</span>
    )}
  </>;

  if (item.onSelect) {
    return <button type="button" className={className} aria-haspopup="dialog" aria-current={item.active ? "true" : undefined} onClick={item.onSelect}>{content}</button>;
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
}

export function DomainNav({ items, brand, footer, onNavigate, renderLink, className = "" }: DomainNavProps) {
  return (
    <aside className={`rc-no-print hidden w-[205px] shrink-0 flex-col gap-[19px] px-[15px] pb-4 pt-[23px] min-[721px]:flex ${className}`}>
      {brand}
      <nav aria-label="Primary workspace navigation" className="flex-1 space-y-[3px] overflow-y-auto">
        <p className="mb-2 pl-3 font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] text-ui-fg-muted">Workspace</p>
        {items.map(item => <NavControl key={item.id} item={item} onNavigate={onNavigate} renderLink={renderLink} />)}
      </nav>
      {footer}
    </aside>
  );
}
