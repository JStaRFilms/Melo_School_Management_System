import type { ReactNode } from "react";

export function WorkspacePanel({ title, titleContent, action, description, compact = false, stackActionOnMobile = false, headingTone = "default", eyebrow, children }: {
  title: string;
  titleContent?: ReactNode;
  action?: ReactNode;
  description?: string;
  compact?: boolean;
  stackActionOnMobile?: boolean;
  headingTone?: "default" | "hero";
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={`min-w-0 border border-ui-border bg-ui-surface ${compact ? "rounded-[14px]" : "rounded-xl"}`}>
      <header className={`flex gap-2 ${action && stackActionOnMobile ? "flex-col items-start py-2.5 min-[721px]:flex-row min-[721px]:items-center min-[721px]:justify-between" : "items-center justify-between"} ${headingTone === "hero" ? "rounded-t-[inherit] bg-[color:var(--melo-hero)] px-3.5 py-2.5 text-[color:var(--melo-hero-fg)]" : compact ? "min-h-[45px] px-2.5 min-[721px]:min-h-[49px] min-[721px]:px-[15px]" : "min-h-12 border-b border-ui-border px-4 sm:px-5"}`}>
        <div className="min-w-0">
          {eyebrow && <p className={`mb-1 font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] ${headingTone === "hero" ? "text-[color:var(--melo-lime)]" : "text-ui-fg-muted"}`}>{eyebrow}</p>}
          <h2 className={headingTone === "hero" ? "text-xl font-extrabold leading-tight tracking-tight" : compact ? "text-[15px] font-extrabold leading-tight tracking-[-.027em] min-[721px]:text-[17px]" : "font-sans text-sm font-semibold text-ui-fg"}>{titleContent ?? title}</h2>
          {description && <p className="mt-0.5 text-[11px] text-ui-fg-muted">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export function WorkspaceProgressTrack({ label, percent }: { label: string; percent: number }) {
  return <progress aria-label={label} value={percent} max={100} className="h-[5px] w-full min-w-0 appearance-none overflow-hidden rounded-full bg-ui-surface-subtle [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-ui-accent-fg [&::-webkit-progress-bar]:bg-ui-surface-subtle [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-ui-accent-fg" />;
}

export function WorkspaceComparison({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map(row => row.value));
  return (
    <ul className="space-y-px px-[11px] pb-2 min-[721px]:px-[15px]">
      {rows.map(row => <li key={row.label} className="grid min-h-7 grid-cols-[minmax(75px,1fr)_2fr_auto] items-center gap-2 text-[11px] font-bold">
        <span className="break-words">{row.label}</span>
        <span aria-hidden="true" className="h-[5px] overflow-hidden rounded-full bg-ui-surface-subtle">
          <span className="block h-full rounded-full bg-ui-accent-fg" style={{ width: `${row.value / max * 100}%` }} />
        </span>
        <span className="min-w-6 text-right font-[family-name:var(--melo-font-mono)] text-[10px]">{row.value}</span>
      </li>)}
    </ul>
  );
}

export function WorkspaceQueueRow({ title, detail, status, action }: { title: ReactNode; detail?: string; status: ReactNode; action: ReactNode }) {
  return (
    <li className="grid min-h-[62px] grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 border-t border-ui-border py-1.5 pl-[11px] pr-1 min-[721px]:gap-2 min-[721px]:pl-4 min-[721px]:pr-3">
      <div className="min-w-0">
        <p className="break-words text-[13px] font-extrabold leading-snug">{title}</p>
        {detail && <p className="mt-0.5 break-words text-[11px] font-semibold leading-snug text-ui-fg-muted">{detail}</p>}
      </div>
      <div className="flex items-center gap-1">{status}{action}</div>
    </li>
  );
}
