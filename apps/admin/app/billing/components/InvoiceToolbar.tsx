import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { workspaceControlClass, workspaceInputClass } from "@school/ui";

export function InvoiceToolbar({ search, onSearch, primaryAction, actions }: {
  search: string;
  onSearch: (value: string) => void;
  primaryAction?: ReactNode;
  actions: { label: string; onSelect: (opener: HTMLElement) => void }[];
}) {
  const searchId = useId();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  function closeActions() {
    if (disclosure.current) disclosure.current.open = false;
    summary.current?.focus();
  }
  useEffect(() => {
    function closeOnOutsidePress(event: PointerEvent) {
      const menu = disclosure.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, []);

  return <div role="group" aria-label="Invoice toolbar" className="flex min-w-0 flex-wrap items-end justify-between gap-2">
    <label htmlFor={searchId} className="grid w-full min-w-0 gap-1 text-xs font-extrabold lg:max-w-xs lg:flex-[1_1_12rem]">
      Search invoices
      <input id={searchId} type="search" value={search} onChange={event => onSearch(event.target.value)}
        placeholder="Name or invoice number" className={workspaceInputClass} />
    </label>
    {(primaryAction || actions.length > 0) && <div className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:w-auto">
      {primaryAction}
      {actions.length > 0 && <>
        <div className="hidden flex-wrap gap-2 lg:flex">
          {actions.map(({ label, onSelect }) => <button key={label} type="button" className={workspaceControlClass} aria-haspopup="dialog"
            onClick={event => onSelect(event.currentTarget)}>{label}</button>)}
        </div>
        <details ref={disclosure} className="relative z-10 ml-auto lg:hidden" onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key !== "Escape" || !event.currentTarget.open) return;
          event.preventDefault();
          closeActions();
        }}>
          <summary ref={summary} className={`${workspaceControlClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            More actions <ChevronDown aria-hidden="true" className="size-3.5" />
          </summary>
          <div className="absolute right-0 mt-1 grid w-max max-w-[calc(100vw-2rem)] gap-1 rounded-xl border border-ui-border bg-ui-surface p-1 shadow-lg">
            {actions.map(({ label, onSelect }) => <button key={label} type="button" className={`${workspaceControlClass} justify-start text-left`} aria-haspopup="dialog"
              onClick={() => {
                closeActions();
                if (summary.current) onSelect(summary.current);
              }}>{label}</button>)}
          </div>
        </details>
      </>}
    </div>}
  </div>;
}
