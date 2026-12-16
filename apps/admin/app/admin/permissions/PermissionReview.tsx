"use client";

import { capabilityLabel } from "@school/shared";
import { workspaceInputClass } from "@school/ui";
import { permissionDiff } from "./permission-workspace";

export function AccessChangeSummary({ diff }: { diff: ReturnType<typeof permissionDiff> }) {
  return <p className="text-xs font-extrabold">+{diff.added.length} added · −{diff.removed.length} removed · {diff.total} total</p>;
}

export function AccessChangeDetails({ diff }: { diff: ReturnType<typeof permissionDiff> }) {
  return <div className="grid gap-3 text-sm sm:grid-cols-2">
    {([["Added", diff.added], ["Removed", diff.removed]] as const).map(([label, permissions]) => <section key={label}>
      <h3 className="text-xs font-extrabold">{label}</h3>
      {permissions.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5">{permissions.map(key => <li key={key}>{capabilityLabel(key)}</li>)}</ul> :
        <p className="mt-1 text-xs text-ui-fg-muted">None</p>}
    </section>)}
  </div>;
}

export function PermissionReviewFields({ reason, onReason, confirmed, onConfirm, confirmLabel, disabled = false }: {
  reason: string;
  onReason: (value: string) => void;
  confirmed: boolean;
  onConfirm: (checked: boolean) => void;
  confirmLabel: string;
  disabled?: boolean;
}) {
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="sr-only">Reason and confirmation</legend>
    <label className="block space-y-1 text-xs font-extrabold">
      Reason for this change
      <textarea className={`${workspaceInputClass} py-2`} rows={2} required minLength={8} maxLength={240}
        placeholder="Write at least 8 characters" value={reason} onChange={event => onReason(event.target.value)} />
    </label>
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" required className="size-4 shrink-0 accent-ui-accent-fg" checked={confirmed} onChange={event => onConfirm(event.target.checked)} />
      {confirmLabel}
    </label>
  </fieldset>;
}
