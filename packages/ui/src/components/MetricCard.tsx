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
  tone = "neutral",
  segments,
  footer,
  className = "",
}: MetricCardProps) {
  return (
    <section
      className={[
        "rounded-xl border border-ui-border bg-ui-surface p-4 sm:p-5",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <p className="text-xs font-medium text-ui-fg-muted">{label}</p>
      <p className="mt-1.5 text-2xl font-bold tracking-tight text-ui-fg tabular-nums">
        {value}
      </p>
      {hint ? (
        <p className={`mt-1 text-xs font-medium ${HINT_TONE_CLASSES[tone]}`}>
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
