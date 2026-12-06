import type { ReactNode } from "react";

export function WorkspacePriority({ title, description, action, metric, label = "First priority", compact = false }: {
  title: string;
  label?: string;
  compact?: boolean;
  description?: string;
  action?: ReactNode;
  metric?: { value: string; label: string };
}) {
  if (compact) return (
    <section aria-label={label} className="flex min-w-0 flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[color:color-mix(in_srgb,var(--melo-lime)_25%,var(--melo-hero))] bg-[color:var(--melo-hero)] p-3 text-[color:var(--melo-hero-fg)] min-[721px]:min-h-[98px] min-[721px]:p-4">
      <div className="min-w-0">
        <p className="font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-[.13em] text-[color:var(--melo-lime)]">{label}</p>
        <h2 className="my-0.5 text-[17px] font-extrabold leading-tight tracking-tight min-[721px]:text-xl">{title}</h2>
        {description && <p className="text-[11px] text-[color:var(--melo-hero-muted)] min-[721px]:text-xs">{description}</p>}
      </div>
      {action}
    </section>
  );
  return (
    <section aria-label={label} className="relative flex min-w-0 items-center justify-between overflow-hidden rounded-[14px] border border-[color:color-mix(in_srgb,var(--melo-lime)_25%,var(--melo-hero))] bg-[color:var(--melo-hero)] text-[color:var(--melo-hero-fg)]">
      <div className="relative z-10 min-w-0 p-4 min-[721px]:px-6 min-[721px]:py-[19px]">
        <p className="font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase leading-[1.1] tracking-[.13em] text-[color:var(--melo-lime)]">{label}</p>
        <h2 className="mb-1 mt-[7px] text-xl font-[760] leading-[1.15] tracking-[-.035em] min-[721px]:text-[25px]">{title}</h2>
        {description && <p className="max-w-[30ch] text-xs font-semibold leading-normal text-[color:var(--melo-hero-muted)] min-[721px]:max-w-none min-[721px]:text-[13px]">{description}</p>}
        {action && <div className="mt-[13px]">{action}</div>}
      </div>
      <div className="pointer-events-none absolute -right-[89px] -top-[78px] grid h-[220px] w-72 items-center justify-end pr-2.5 opacity-[.46] min-[721px]:relative min-[721px]:right-auto min-[721px]:top-auto min-[721px]:h-auto min-[721px]:w-[min(34%,288px)] min-[721px]:shrink-0 min-[721px]:self-stretch min-[721px]:opacity-100">
        <svg aria-hidden="true" viewBox="0 0 288 160" preserveAspectRatio="xMaxYMid slice" className="absolute inset-0 h-full w-full text-[color:var(--melo-lime)] opacity-[.28]">
          <g fill="none" stroke="currentColor">
            {[44, 60, 76, 92, 108].map(radius => <circle key={radius} cx="224" cy="82" r={radius} />)}
            <path d="M116 82H332M224-26v216" strokeDasharray="2 7" />
          </g>
        </svg>
        {metric && <div className="relative hidden w-[108px] text-center min-[721px]:block">
          <strong className="block font-[family-name:var(--melo-font-mono)] text-[46px] font-semibold leading-[.98] tracking-[-.08em]">{metric.value}</strong>
          <span className="mt-[7px] block text-[10px] font-semibold leading-tight text-[color:var(--melo-hero-muted)]">{metric.label}</span>
        </div>}
      </div>
    </section>
  );
}
