"use client";

import { useId, useState } from "react";
import { Building2, ChevronDown } from "lucide-react";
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
}

export function BranchSwitcher({
  currentBranch,
  availableBranches,
  onSelectBranch,
  disabled = false,
  className = "",
}: BranchSwitcherProps) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branches = availableBranches.filter(branch => branch.status === "active");

  const canSelect =
    !disabled &&
    !!onSelectBranch &&
    branches.length > 1 &&
    branches.some(branch => branch.schoolId === currentBranch.schoolId);

  // If there are no other active branches to switch to, or if switching is disabled on this route,
  // do not render any switcher or disclaimer clutter.
  if (!canSelect) {
    return null;
  }

  const hasIndependentSchools =
    branches.some((branch) => branch.groupName === null) ||
    new Set(branches.map((branch) => branch.groupName).filter(Boolean)).size > 1;
  const scopeLabel = hasIndependentSchools ? "Active school" : "Active branch";

  return (
    <div className={`relative flex w-full max-w-[min(100%,210px)] items-center min-w-0 ${className}`}>
      <label htmlFor={id} className="sr-only">
        {scopeLabel}
      </label>
      <div className="relative flex w-full max-w-full min-w-0 items-center">
        <Building2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ui-fg-muted min-[1200px]:group-data-[sidebar-compact=true]/sidebar:left-2 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:text-ui-fg-muted" />
        <select
          id={id}
          aria-label={scopeLabel}
          value={currentBranch.schoolId}
          disabled={pending}
          className="h-10 w-full min-w-0 max-w-full truncate rounded-xl border border-ui-border bg-ui-surface pl-7 pr-7 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg transition-colors cursor-pointer appearance-none shadow-2xs sm:h-8 sm:rounded-lg min-[1200px]:group-data-[sidebar-compact=true]/sidebar:size-[44px] min-[1200px]:group-data-[sidebar-compact=true]/sidebar:border-ui-border min-[1200px]:group-data-[sidebar-compact=true]/sidebar:bg-ui-surface min-[1200px]:group-data-[sidebar-compact=true]/sidebar:p-0 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:text-transparent min-[1200px]:group-data-[sidebar-compact=true]/sidebar:hover:bg-ui-surface-subtle min-[1200px]:group-data-[sidebar-compact=true]/sidebar:focus:ring-ui-accent-fg min-[1200px]:group-data-[sidebar-compact=true]/sidebar:[&_option]:text-ui-fg"
          onChange={event => {
            const target = branches.find(branch => branch.schoolId === event.target.value);
            if (!target || target.schoolId === currentBranch.schoolId || !onSelectBranch) return;
            setPending(true);
            setError(null);
            void Promise.resolve(onSelectBranch(target))
              .catch(() => setError(hasIndependentSchools ? "School switch failed." : "Branch switch failed."))
              .finally(() => setPending(false));
          }}
        >
          {branches.map(branch => (
            <option key={branch.schoolId} value={branch.schoolId}>
              {formatBranchName(branch, branches)}{branch.isHeadquarters ? " (HQ)" : ""}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2 h-3 w-3 text-ui-fg-muted min-[1200px]:group-data-[sidebar-compact=true]/sidebar:text-ui-fg-muted" />
      </div>
      {(pending || error) && (
        <span role={pending ? "status" : "alert"} className={`ml-1.5 text-[10px] font-medium min-[1200px]:group-data-[sidebar-compact=true]/sidebar:absolute min-[1200px]:group-data-[sidebar-compact=true]/sidebar:left-full min-[1200px]:group-data-[sidebar-compact=true]/sidebar:z-50 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:whitespace-nowrap min-[1200px]:group-data-[sidebar-compact=true]/sidebar:rounded-md min-[1200px]:group-data-[sidebar-compact=true]/sidebar:border min-[1200px]:group-data-[sidebar-compact=true]/sidebar:border-ui-border min-[1200px]:group-data-[sidebar-compact=true]/sidebar:bg-ui-surface min-[1200px]:group-data-[sidebar-compact=true]/sidebar:px-2 min-[1200px]:group-data-[sidebar-compact=true]/sidebar:py-1 ${pending ? "animate-pulse text-ui-fg-muted" : "text-status-error-fg"}`}>
          {pending ? "Switching…" : error}
        </span>
      )}
    </div>
  );
}
