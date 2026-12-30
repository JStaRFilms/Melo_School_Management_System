"use client";

export function RedactableText({ value, kind, redacted, onToggle, className = "", title = "Click to redact" }: {
  value: string;
  kind: "email" | "name";
  redacted: boolean;
  onToggle: () => void;
  className?: string;
  title?: string;
}) {
  return <button type="button" aria-pressed={redacted}
    aria-label={redacted ? `Reveal hidden ${kind}` : undefined}
    title={redacted ? undefined : title}
    onClick={event => { event.stopPropagation(); onToggle(); }}
    className={`relative inline-flex max-w-full items-center gap-1 rounded text-left align-baseline [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent-fg ${redacted ? "rounded-full border border-ui-border bg-ui-surface-subtle px-1.5 text-ui-fg-muted" : "hover:bg-ui-surface-subtle hover:underline"} ${className}`}>
    {redacted ? <><svg aria-hidden="true" viewBox="0 0 24 24" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.6 5.3A10.7 10.7 0 0 1 12 5c5.5 0 9 5 10 7a14 14 0 0 1-2.1 3M6.3 6.3C4.2 7.7 2.7 10 2 12c1 2 4.5 7 10 7 1.9 0 3.6-.6 5-1.4" /></svg><span aria-hidden="true" className="whitespace-nowrap">{kind === "email" ? "••••••@••••••" : "••••••••"}</span></> : <span className="min-w-0">{value}</span>}
  </button>;
}
