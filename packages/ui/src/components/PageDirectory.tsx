import { useId, type ReactNode } from "react";
import type { NavLinkRenderer } from "./DomainNav";

export function PageDirectory({ groups, renderLink }: {
  groups: { title: string; description?: string; links: { href: string; label: string; active: boolean }[] }[];
  renderLink: NavLinkRenderer;
}): ReactNode {
  const id = useId();
  return <div className="grid items-start gap-x-5 gap-y-4 min-[721px]:grid-cols-2 min-[1100px]:grid-cols-3">
    {groups.map(({ title, description, links }, index) => <section key={title} aria-labelledby={`${id}-${index}`} className="min-w-0">
      <div className={`mb-1 border-b-2 pb-2 ${links.some(link => link.active) ? "border-ui-fg" : "border-ui-border"}`}>
        <h3 id={`${id}-${index}`} className="text-base font-extrabold text-ui-fg">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-ui-fg-muted">{description}</p>}
      </div>
      <ul className="space-y-0.5">
        {links.map(({ href, label, active }) => <li key={href}>
          {renderLink({ href, "aria-current": active ? "page" : undefined,
            className: `flex min-h-11 items-center justify-between gap-2 rounded-lg border-l-2 px-2.5 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg ${active ? "border-ui-fg bg-[color:var(--melo-nav-selected)] font-semibold text-ui-fg" : "border-transparent font-normal text-ui-fg hover:bg-ui-surface-subtle hover:underline"}`,
            children: <><span>{label}</span>{active && <span aria-hidden="true" className="text-[10px] font-bold text-ui-fg">Current</span>}</>,
          })}
        </li>)}
      </ul>
    </section>)}
  </div>;
}
