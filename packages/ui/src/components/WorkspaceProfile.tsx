"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { StudentStatusAvatar } from "./StudentStatusGrid";

export const workspaceIdentityLinkClass = "rounded-sm text-ui-accent-fg underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg";

export function WorkspaceProfileIdentity({ name, photoUrl, title, badge, detail, heading: Heading = "h2" }: {
  name: string; photoUrl: string | null; title?: ReactNode; badge?: ReactNode; detail: string; heading?: "h1" | "h2" | "h3";
}) {
  return <div className="flex items-center gap-3">
    <StudentStatusAvatar name={name} photoUrl={photoUrl} status="neutral" className="size-14 sm:size-16" />
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Heading className={`min-w-0 break-words font-extrabold leading-tight tracking-[-.045em] ${Heading === "h1" ? "text-[28px] sm:text-[36px]" : "text-[24px]"}`}>{title ?? name}</Heading>
        {badge}
      </div>
      <p className="mt-0.5 break-words text-xs font-semibold text-ui-fg-muted sm:text-sm">{detail}</p>
    </div>
  </div>;
}

export function WorkspaceTabStrip<T extends string>({ id, label, tabs, active, onSelect, fill = false }: {
  id: string; label: string; tabs: readonly { value: T; label: string }[]; active: T; onSelect: (value: T) => void;
  /** Share the full width: two tabs per row on phones, one row from 721px. */
  fill?: boolean;
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  return <div role="tablist" aria-label={label} className={fill ? "flex flex-wrap" : "flex gap-0.5 overflow-x-auto"} onKeyDown={event => {
    const index = tabs.findIndex(tab => buttons.current.get(tab.value) === event.target);
    if (index < 0) return;
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft"
      ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next === -1) return;
    event.preventDefault();
    buttons.current.get(tabs[next].value)?.focus();
    onSelect(tabs[next].value);
  }}>
    {tabs.map(({ value, label: text }) => <button key={value} type="button" role="tab" id={`${id}-${value}`} aria-controls={`${id}-${value}-panel`}
      aria-selected={value === active} tabIndex={value === active ? 0 : -1} ref={element => {
        if (element) buttons.current.set(value, element);
        else buttons.current.delete(value);
      }} onClick={() => onSelect(value)}
      className={`min-h-11 ${fill ? "grow basis-1/2 min-[721px]:basis-0" : "shrink-0"} border-b-2 px-2.5 text-xs font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${value === active ? "border-ui-accent-fg bg-[color:var(--melo-nav-selected)] text-ui-fg" : "border-transparent text-ui-fg-muted hover:bg-ui-surface-subtle"}`}>{text}</button>)}
  </div>;
}

export function ExpandableChipList({ items, previewCount, expandLabel, collapseLabel }: {
  items: ReadonlyArray<{ id: string; label: string }>; previewCount: number; expandLabel: string; collapseLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <div className="space-y-2">
    <ul id={id} className="flex flex-wrap gap-1.5">
      {items.slice(0, expanded ? items.length : previewCount).map(item => <li key={item.id}
        className="max-w-full break-words rounded-md border border-ui-border bg-ui-surface-subtle px-2 py-1 text-xs font-bold">{item.label}</li>)}
    </ul>
    {items.length > previewCount && <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}
      className="min-h-11 rounded-sm text-left text-xs font-extrabold text-ui-accent-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg" >
      <span aria-hidden="true">{expanded ? "▾" : "▸"} </span>{expanded ? collapseLabel : expandLabel}
    </button>}
  </div>;
}
