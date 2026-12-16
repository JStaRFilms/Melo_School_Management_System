"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { CAPABILITY_AREAS, CAPABILITY_METADATA, canonicalPermissionKeys, capabilityLabel } from "@school/shared";
import { StatusBadge, workspaceInputClass } from "@school/ui";

const compactBadge = "px-1.5 py-0 text-[10px] leading-4";
type PermissionState = { checked: boolean; status?: string; disabled?: boolean; reset?: () => void };

function permissionGroups(keys: readonly string[]) {
  const canonical = canonicalPermissionKeys(keys);
  return [...CAPABILITY_AREAS, "Other permissions"].map(area => ({
    area,
    keys: canonical.filter(key => (CAPABILITY_METADATA.get(key)?.area ?? "Other permissions") === area),
  })).filter(group => group.keys.length);
}

export function PermissionList({ permissions }: { permissions: readonly string[] }) {
  const groups = permissionGroups(permissions);
  if (!groups.length) return <p className="text-sm text-ui-fg-muted">No permissions.</p>;
  return <div className="divide-y divide-ui-border">
    {groups.map(({ area, keys }) => <section key={area} className="py-2.5">
      <h3 className="text-xs font-extrabold text-ui-accent-fg">{area}</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {keys.map(key => <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {capabilityLabel(key)}
          {CAPABILITY_METADATA.get(key)?.sensitive && <StatusBadge label="Sensitive" tone="warning" borderStyle="dashed" className={compactBadge} />}
        </li>)}
      </ul>
    </section>)}
  </div>;
}

export function PermissionPicker({ catalog, legend, stateFor, onToggle, disabled, filter }: {
  catalog: readonly string[];
  legend: string;
  stateFor: (key: string) => PermissionState;
  onToggle: (key: string, checked: boolean) => void;
  disabled?: boolean;
  filter?: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = permissionGroups(catalog);
  const visible = groups.map(({ area, keys }) => ({ area, keys, matches: keys.filter(key => {
    const metadata = CAPABILITY_METADATA.get(key);
    const text = `${capabilityLabel(key)} ${metadata?.description ?? ""} ${area}`.toLowerCase();
    return terms.every(term => text.includes(term));
  }) })).filter(group => group.matches.length);

  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <legend className="sr-only">{legend}</legend>
    <label className="block space-y-1 text-xs font-extrabold">
      Find a permission
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} className={workspaceInputClass} placeholder="Try bank details, waivers or report cards" />
    </label>
    {filter}
    {!visible.length && <p role="status" className="py-2 text-sm text-ui-fg-muted">No permissions match.</p>}
    <div key={terms.length ? "search" : "browse"} className="border-b border-ui-border">
      {visible.map(({ area, keys, matches }, index) => <details key={area} open={terms.length > 0 || index === 0}
        className="group border-t border-ui-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-sm px-1 text-xs font-extrabold text-ui-accent-fg focus-visible:outline focus-visible:outline-ui-accent-fg [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3 group-open:rotate-90" aria-hidden="true" />
          {area}
          <span className="ml-auto font-semibold text-ui-fg-muted">{keys.filter(key => stateFor(key).checked).length} of {keys.length} on</span>
        </summary>
        <ul>
          {matches.map(key => {
            const metadata = CAPABILITY_METADATA.get(key);
            const label = capabilityLabel(key);
            const { checked, status, reset, disabled: rowDisabled } = stateFor(key);
            return <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-ui-border px-1 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-extrabold">{label}</p>
                <p className="mt-0.5 text-xs text-ui-fg-muted">{metadata?.description}</p>
                {metadata?.sensitive && <StatusBadge label="Sensitive" tone="warning" borderStyle="dashed" className={compactBadge} />}
              </div>
              <div className="flex items-center justify-end gap-1 sm:gap-2">
                {(status || reset) && <div className="flex flex-col items-end gap-0.5">
                  {status && <StatusBadge label={status} className={compactBadge}
                    tone={status === "Added extra" ? "success" : status === "Removed from role" ? "error" : "neutral"}
                    borderStyle={status === "Added extra" ? "dashed" : status === "Removed from role" ? "dotted" : "solid"} />}
                  {reset && <button type="button" disabled={rowDisabled} onClick={reset} aria-label={`Reset ${label.toLowerCase()} to role default`}
                    className="min-h-8 max-w-24 text-right text-[11px] font-bold leading-tight text-ui-accent-fg hover:underline disabled:opacity-50">Reset to role default</button>}
                </div>}
                <label className="relative grid size-11 shrink-0 cursor-pointer place-items-center has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                  <input type="checkbox" aria-label={label} checked={checked} disabled={rowDisabled} onChange={event => onToggle(key, event.target.checked)}
                    className="peer sr-only" />
                  <span aria-hidden="true" className="h-5 w-[34px] rounded-full border border-ui-border bg-ui-surface-subtle p-0.5 peer-checked:border-ui-accent-fg peer-checked:bg-ui-accent-fg peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ui-accent-fg peer-checked:[&>span]:translate-x-[13px] peer-checked:[&>span]:bg-ui-surface">
                    <span className="block size-3.5 rounded-full bg-ui-fg-muted" />
                  </span>
                </label>
              </div>
            </li>;
          })}
        </ul>
      </details>)}
    </div>
  </fieldset>;
}

export function CapabilityChecklist({ catalog, selected, onChange, disabled, legend }: {
  catalog: string[];
  selected: string[];
  onChange: (caps: string[]) => void;
  disabled?: boolean;
  legend: string;
}) {
  const canonical = canonicalPermissionKeys(selected);
  return <PermissionPicker catalog={catalog} legend={legend} disabled={disabled}
    stateFor={key => ({ checked: canonical.includes(key) })}
    onToggle={(key, checked) => onChange(checked ? [...canonical, key] : canonical.filter(value => value !== key))} />;
}
