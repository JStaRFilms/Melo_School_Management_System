"use client";

export function CapabilityChecklist({
  catalog,
  selected,
  onChange,
  disabled = false,
  legend,
}: {
  catalog: string[];
  selected: string[];
  onChange: (caps: string[]) => void;
  disabled?: boolean;
  legend: string;
}) {
  const domains = [...new Set(catalog.map((c) => c.split(".")[0]))];

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
        {legend}{" "}
        <span className="font-normal normal-case tracking-normal text-ui-fg-muted">
          ({selected.length} selected)
        </span>
      </legend>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {domains.map((domain) => {
          const domainCaps = catalog.filter((c) => c.startsWith(`${domain}.`));
          const selectedCount = selected.filter((c) =>
            c.startsWith(`${domain}.`),
          ).length;

          return (
            <details
              key={domain}
              className="min-w-0 rounded-xl border border-ui-border bg-ui-surface p-3"
            >
              <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold capitalize text-ui-fg">
                {domain}{" "}
                <span className="rounded-full bg-ui-surface-subtle px-2 py-0.5 text-[11px] font-medium normal-case text-ui-fg-muted">
                  {selectedCount} selected
                </span>
              </summary>
              <div className="mt-2.5 space-y-2 border-t border-ui-border pt-2.5">
                {domainCaps.map((cap) => (
                  <label
                    key={cap}
                    className="flex min-h-9 cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 text-xs text-ui-fg hover:bg-ui-surface-subtle"
                  >
                    <input
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-ui-border accent-ui-accent focus:ring-ui-accent-fg"
                      type="checkbox"
                      checked={selected.includes(cap)}
                      onChange={(e) =>
                        onChange(
                          e.target.checked
                            ? [...selected, cap]
                            : selected.filter((c) => c !== cap),
                        )
                      }
                    />
                    <span className="min-w-0 break-words font-mono text-[11px]">
                      {cap}
                    </span>
                  </label>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </fieldset>
  );
}
