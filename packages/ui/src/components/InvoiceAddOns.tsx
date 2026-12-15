"use client";

import { useId, useState } from "react";

export function InvoiceAddOns({ items, onChange, disabled = false }: {
  items: readonly { id: string; label: string; price: string; selected: boolean; blockedReason?: string }[];
  onChange?: (id: string, selected: boolean) => Promise<string | void>;
  disabled?: boolean;
}) {
  const prefix = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!items.length) return null;

  return <section aria-labelledby={`${prefix}-heading`} className="space-y-1">
    <h3 id={`${prefix}-heading`} className="text-sm font-bold">Optional add-ons</h3>
    <ul className="divide-y divide-ui-border">
      {items.map((item, index) => {
        const reasonId = `${prefix}-${index}-reason`;
        return <li key={item.id} className="py-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {onChange ? <label className="inline-flex min-h-8 items-center gap-2 font-semibold">
              <input type="checkbox" className="size-4 accent-ui-accent" checked={item.selected}
                disabled={disabled || saving || !!item.blockedReason} aria-describedby={item.blockedReason ? reasonId : undefined}
                onChange={async event => {
                  const selected = event.currentTarget.checked;
                  setError(undefined);
                  setSaving(true);
                  try {
                    const message = await onChange(item.id, selected);
                    if (message) setError(message);
                  } finally {
                    setSaving(false);
                  }
                }} />
              {item.label} — {item.price}
            </label> : <span>{item.label} — {item.price}</span>}
            <span className="text-xs text-ui-fg-muted">{item.selected ? "Included" : "Optional"}</span>
          </div>
          {onChange && item.blockedReason && <p id={reasonId} className="mt-1 text-xs text-ui-fg-muted">{item.blockedReason}</p>}
        </li>;
      })}
    </ul>
    {saving && <p role="status" className="text-sm text-ui-fg-muted">Saving add-ons…</p>}
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
  </section>;
}
