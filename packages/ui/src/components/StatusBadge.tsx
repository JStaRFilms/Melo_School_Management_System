import type { ReactNode } from "react";
import { PAYMENT_STATUS_META } from "../tokens";
import type { UiPaymentStatus, UiStatusTone } from "../types";

export interface StatusBadgeProps {
  label?: string;
  tone?: UiStatusTone;
  paymentStatus?: UiPaymentStatus;
  borderStyle?: "solid" | "dashed" | "dotted";
  icon?: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<UiStatusTone, string> = {
  success: "bg-status-success-bg text-status-success-fg border-status-success-border",
  warning: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
  error: "bg-status-error-bg text-status-error-fg border-status-error-border",
  info: "bg-status-info-bg text-status-info-fg border-status-info-border",
  neutral: "bg-ui-surface-subtle text-ui-fg-muted border-ui-border",
};

const BORDER_STYLE_CLASSES: Record<"solid" | "dashed" | "dotted", string> = {
  solid: "border-solid",
  dashed: "border-dashed",
  dotted: "border-dotted",
};

/**
 * Protected semantic status pill.
 * Never styled with school tenant brand colors; pairs color with text label + border style.
 */
export function StatusBadge({
  label,
  tone,
  paymentStatus,
  borderStyle,
  icon,
  className = "",
}: StatusBadgeProps) {
  const paymentMeta = paymentStatus ? PAYMENT_STATUS_META[paymentStatus] : null;
  const resolvedTone: UiStatusTone = tone ?? paymentMeta?.tone ?? "neutral";
  const resolvedBorder = borderStyle ?? paymentMeta?.borderStyle ?? "solid";
  const resolvedLabel = label ?? paymentMeta?.label ?? "";

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 whitespace-nowrap",
        TONE_CLASSES[resolvedTone],
        BORDER_STYLE_CLASSES[resolvedBorder],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      <span>{resolvedLabel}</span>
    </span>
  );
}
