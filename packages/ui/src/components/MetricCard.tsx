import type { ReactNode } from "react";
import type { UiStatusTone } from "../types";

export interface MetricSegment {
  label: string;
  percentage: number;
  tone: Exclude<UiStatusTone, "neutral">;
}

export interface MetricCardProps {
  label: string;
  value: string;
  hint?: string;
  grouped?: boolean;
  compact?: boolean;
  appearance?: "default" | "hero";
  tone?: UiStatusTone;
  segments?: MetricSegment[];
  footer?: ReactNode;
  className?: string;
}

const HINT_TONE_CLASSES: Record<UiStatusTone, string> = {
  success: "text-status-success-fg",
  warning: "text-status-warning-fg",
  error: "text-status-error-fg",
  info: "text-status-info-fg",
  neutral: "text-ui-fg-muted",
};

const SEGMENT_TONE_CLASSES: Record<Exclude<UiStatusTone, "neutral">, string> = {
  success: "bg-status-success-border",
  warning: "bg-status-warning-border",
  error: "bg-status-error-border",
  info: "bg-status-info-border",
};

export function MetricCard({
  label,
  value,
  hint,
  grouped = false,
  compact = false,
  appearance = "default",
  tone = "neutral",
  segments,
  footer,
  className = "",
}: MetricCardProps) {
  const hero = appearance === "hero";
  const muted = hero ? "text-[color:var(--melo-hero-muted)]" : "text-ui-fg-muted";
  return (
    <section
      className={[
        hero ? "bg-[color:var(--melo-hero)] text-[color:var(--melo-hero-fg)]" : "bg-ui-surface text-ui-fg",
        compact ? "min-w-0 px-3 py-2.5 min-[721px]:px-[15px] min-[721px]:py-[13px]" : "min-w-0 p-3.5 sm:p-5",
        grouped ? "" : "rounded-xl border border-ui-border",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <p className={`text-xs ${muted} ${compact ? "font-bold leading-tight" : "font-medium"}`}>{label}</p>
      <p className={`break-words tabular-nums ${compact ? "mt-[5px] text-[22px] font-extrabold leading-[1.16] tracking-[-.05em] min-[721px]:text-[27px]" : "mt-1.5 text-xl font-semibold tracking-tight lg:text-2xl"}`}>
        {value}
      </p>
      {hint ? (
        <p className={`mt-1 ${compact ? "text-[11px] font-semibold" : "text-xs font-medium"} ${hero ? muted : HINT_TONE_CLASSES[tone]}`}>
          {hint}
        </p>
      ) : null}
      {segments && segments.length > 0 ? (
        <div
          className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-ui-surface-subtle"
          role="img"
          aria-label={segments
            .map((segment) => `${segment.label} ${Math.round(segment.percentage)}%`)
            .join(", ")}
        >
          {segments.map((segment) => (
            <div
              key={segment.label}
              className={SEGMENT_TONE_CLASSES[segment.tone]}
              style={{
                width: `${Math.max(0, Math.min(100, segment.percentage))}%`,
              }}
            />
          ))}
        </div>
      ) : null}
      {footer ? <div className="mt-3">{footer}</div> : null}
    </section>
  );
}
