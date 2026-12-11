import { ArrowDown, ArrowUp } from "lucide-react";
import type { SortDirection } from "../types";

export function BillingSort<Key extends string>({ options, sortKey, direction, onChange }: {
  options: ReadonlyArray<readonly [Key, string]>; sortKey: Key; direction: SortDirection; onChange?: (key: Key) => void;
}) {
  if (!onChange) return null;
  const Direction = direction === "asc" ? ArrowUp : ArrowDown;
  return <div className="flex shrink-0 items-center gap-0.5">
    <select aria-label="Sort by" value={sortKey} onChange={event => {
      const next = options.find(([value]) => value === event.target.value);
      if (next) onChange(next[0]);
    }} className="min-h-11 max-w-[108px] rounded-md bg-ui-surface text-[11px] font-bold text-ui-fg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
      {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <button type="button" aria-label={direction === "desc" ? "Sort ascending" : "Sort descending"} title={direction === "desc" ? "Sort ascending" : "Sort descending"} onClick={() => onChange(sortKey)} className="grid size-11 place-items-center rounded-lg text-ui-accent-fg hover:bg-ui-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg"><Direction className="size-3.5" /></button>
  </div>;
}
