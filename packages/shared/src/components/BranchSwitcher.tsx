"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Building2, ChevronDown, ChevronRight } from "lucide-react";
import { StatusBadge } from "@school/ui";
import { formatBranchName } from "../branch-display";

export interface BranchSummary {
  schoolId: string;
  name: string;
  slug: string;
  branchLabel?: string;
  address?: string;
  isHeadquarters: boolean;
  status: "active" | "suspended";
  membershipRoleTitle?: string | null;
  legacyRole?: string | null;
  groupName?: string | null;
  groupSlug?: string | null;
}

export interface BranchSwitcherProps {
  currentBranch: BranchSummary;
  /** Only server-validated branches. Group linkage alone is not authorization. */
  availableBranches: BranchSummary[];
  onSelectBranch?: (targetBranch: BranchSummary) => boolean | void | Promise<boolean | void>;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
  placement?: "rail" | "header" | "drawer";
}

export function BranchSwitcher({ currentBranch, availableBranches, onSelectBranch, disabled = false, className = "", placement = "rail" }: BranchSwitcherProps) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef(new Map<string, HTMLButtonElement>());
  const [open, setOpen] = useState(false);
  const [focusId, setFocusId] = useState(currentBranch.schoolId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const branches = availableBranches.filter(branch => branch.status === "active");
  const currentIndex = branches.findIndex(branch => branch.schoolId === currentBranch.schoolId);
  const canSelect = !disabled && !!onSelectBranch && branches.length > 1 && currentIndex !== -1;
  const shown = canSelect && open;
  const focused = branches.some(branch => branch.schoolId === focusId) ? focusId : currentBranch.schoolId;

  useEffect(() => {
    if (!shown) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [shown]);
  useEffect(() => {
    if (shown) options.current.get(focused)?.focus();
  }, [shown, focused]);

  if (!canSelect) return null;

  const independent = branches.some(branch => branch.groupName === null) ||
    new Set(branches.map(branch => branch.groupName).filter(Boolean)).size > 1;
  const kind = independent ? "school" : "branch";
  const name = (branch: BranchSummary) => `${formatBranchName(branch, branches)}${branch.isHeadquarters ? " (HQ)" : ""}`;
  const position = placement === "drawer" ? "mt-1.5 w-full" : placement === "header" ? "absolute left-0 top-full mt-1.5 w-[min(304px,calc(100vw-2rem))]" :
    "absolute bottom-full left-0 mb-1.5 w-[min(304px,calc(100vw-2rem))] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:bottom-0 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:left-full min-[1200px]:group-data-[sidebar-compact=true]/sidebar:mb-0 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:ml-2";

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  async function select(branch: BranchSummary) {
    close();
    if (pending || branch.schoolId === currentBranch.schoolId || !onSelectBranch) return;
    setPending(true); setError("");
    try {
      // A false result means the caller’s unsaved-changes prompt was cancelled.
      await onSelectBranch(branch);
    } catch {
      setError(`Couldn’t switch ${kind}. Try again.`);
    } finally { setPending(false); }
  }
  return <div ref={container} className={`relative w-full min-w-0 ${placement === "header" ? "max-w-[210px]" : ""} ${className}`} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={trigger} type="button" aria-label={`Active ${kind}: ${name(currentBranch)}`} aria-haspopup="listbox" aria-expanded={shown} aria-controls={shown ? id : undefined}
      aria-disabled={pending} aria-busy={pending}
      className="flex min-h-[44px] w-full min-w-0 items-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-2 py-1.5 text-left text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg aria-disabled:cursor-wait min-[1200px]:group-data-[sidebar-compact=true]/sidebar:size-[44px] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:justify-center min-[1200px]:group-data-[sidebar-compact=true]/sidebar:gap-0.5 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:p-0"
      onClick={() => {
        if (pending) return;
        if (shown) close();
        else { setFocusId(currentBranch.schoolId); setOpen(true); }
      }} onKeyDown={event => {
        if (event.key === "Escape" && shown) { event.preventDefault(); event.stopPropagation(); close(); }
        if (!pending && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setFocusId(currentBranch.schoolId);
          if (shown) options.current.get(currentBranch.schoolId)?.focus();
          else setOpen(true);
        }
      }}>
      <Building2 className="size-3.5 shrink-0 text-ui-fg-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:hidden">
        <span className="block text-[10px] font-semibold leading-tight text-ui-fg-muted">Active {kind}</span>
        <span className="line-clamp-2 break-words text-xs font-extrabold leading-tight">{name(currentBranch)}</span>
      </span>
      <ChevronDown className={`size-3 shrink-0 text-ui-fg-muted ${shown ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
    {(pending || error) && <p role={pending ? "status" : "alert"}
      className={`rounded-md border border-ui-border bg-ui-surface px-2 py-1 text-[11px] font-semibold ${placement === "rail" ? "absolute left-0 top-full z-[60] mt-1 w-max max-w-[190px]" : "mt-1"} ${pending ? "text-ui-fg-muted" : "text-status-error-fg"}`}>
      {pending ? `Switching ${kind}…` : error}
    </p>}
    {shown && <div className={`${position} z-[60] rounded-xl border border-ui-border bg-ui-surface p-1.5 shadow-lg`}>
      <p id={`${id}-label`} className="px-1.5 pb-1 pt-0.5 text-xs font-bold text-ui-fg-muted">Switch {kind}</p>
      <div id={id} role="listbox" aria-labelledby={`${id}-label`} className="max-h-[45dvh] space-y-0.5 overflow-y-auto overscroll-contain" onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); close(); return;
        }
        const index = branches.findIndex(branch => branch.schoolId === focused);
        const next = event.key === "Home" ? 0 : event.key === "End" ? branches.length - 1 :
          event.key === "ArrowDown" ? (index + 1) % branches.length : event.key === "ArrowUp" ? (index + branches.length - 1) % branches.length : -1;
        if (next !== -1) { event.preventDefault(); setFocusId(branches[next].schoolId); }
      }}>
        {branches.map(branch => {
          const selected = branch.schoolId === currentBranch.schoolId;
          const subtitle = branch.isHeadquarters ? "Headquarters" : branch.branchLabel?.trim() || (independent ? branch.groupName : undefined);
          return <button key={branch.schoolId} type="button" role="option" aria-selected={selected} tabIndex={branch.schoolId === focused ? 0 : -1}
            ref={element => { if (element) options.current.set(branch.schoolId, element); else options.current.delete(branch.schoolId); }}
            onClick={() => void select(branch)} className={`flex min-h-11 w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${selected ? "border-ui-border bg-[color:var(--melo-nav-selected)]" : "border-transparent hover:bg-ui-surface-subtle"}`}>
            <span className="min-w-0 flex-1 break-words text-xs font-extrabold leading-tight">
              {name(branch)}{subtitle && <span className="mt-0.5 block text-[11px] font-semibold text-ui-fg-muted">{subtitle}</span>}
            </span>
            {selected ? <StatusBadge label="Current" className="shrink-0 px-1.5 py-0 text-[10px] leading-4" /> : <ChevronRight className="size-3.5 shrink-0 text-ui-fg-muted" aria-hidden="true" />}
          </button>;
        })}
      </div>
    </div>}
  </div>;
}
