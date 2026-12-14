"use client";

import { useEffect, useMemo, useState } from "react";
import { Clock, Lock, Timer, Unlock } from "lucide-react";

function formatDate(dateStr: string | null) {
  if (!dateStr) return "Not set";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export type EditingWindowState =
  | "always_open"
  | "missing_dates"
  | "active"
  | "upcoming"
  | "closed";

export function getEditingWindowStatus(
  startsAt: string | null,
  endsAt: string | null,
  isEnabled: boolean,
  nowMs: number
): {
  state: EditingWindowState;
  label: string;
  badgeClass: string;
  barClass: string;
  icon: "unlock" | "timer" | "clock" | "lock";
} {
  if (!isEnabled) {
    return {
      state: "always_open",
      label: "Always open",
      badgeClass: "bg-ui-surface-subtle text-ui-fg border-ui-border",
      barClass: "bg-ui-surface-subtle",
      icon: "unlock",
    };
  }

  const start = startsAt ? new Date(startsAt) : null;
  const end = endsAt ? new Date(endsAt) : null;
  const validStart = start && !Number.isNaN(start.getTime()) ? start.getTime() : null;
  const validEnd = end && !Number.isNaN(end.getTime()) ? end.getTime() : null;

  if (validEnd === null || (validStart !== null && validEnd <= validStart)) {
    return {
      state: "missing_dates",
      label: "Dates required",
      badgeClass: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
      barClass: "bg-status-warning-bg",
      icon: "timer",
    };
  }

  if (validStart !== null && nowMs < validStart) {
    return {
      state: "upcoming",
      label: "Opening soon",
      badgeClass: "bg-status-info-bg text-status-info-fg border-status-info-border",
      barClass: "bg-brand-progress",
      icon: "timer",
    };
  }

  if (nowMs <= validEnd) {
    return {
      state: "active",
      label: "Window active",
      badgeClass: "bg-status-success-bg text-status-success-fg border-status-success-border",
      barClass: "bg-status-success-border",
      icon: "clock",
    };
  }

  return {
    state: "closed",
    label: "Window closed",
    badgeClass: "bg-status-error-bg text-status-error-fg border-status-error-border",
    barClass: "bg-status-error-bg",
    icon: "lock",
  };
}

export function EditingWindowStatusIcon({
  icon,
}: {
  icon: "unlock" | "timer" | "clock" | "lock";
}) {
  if (icon === "clock") return <Clock className="w-3.5 h-3.5" />;
  if (icon === "timer") return <Timer className="w-3.5 h-3.5" />;
  if (icon === "lock") return <Lock className="w-3.5 h-3.5" />;
  return <Unlock className="w-3.5 h-3.5" />;
}

interface ProtocolTimelineProps {
  startsAt: string | null;
  endsAt: string | null;
  isEnabled: boolean;
}

export function ProtocolTimeline({
  startsAt,
  endsAt,
  isEnabled,
}: ProtocolTimelineProps) {
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const progressPercent = useMemo(() => {
    if (!isEnabled) return 0;

    const start = startsAt ? new Date(startsAt) : null;
    const end = endsAt ? new Date(endsAt) : null;
    const validStart = start && !Number.isNaN(start.getTime()) ? start.getTime() : null;
    const validEnd = end && !Number.isNaN(end.getTime()) ? end.getTime() : null;

    if (validStart === null || validEnd === null || validEnd <= validStart) {
      return 0;
    }

    const progress = ((nowTick - validStart) / (validEnd - validStart)) * 100;
    return Math.min(100, Math.max(0, progress));
  }, [endsAt, isEnabled, nowTick, startsAt]);

  const status = useMemo(
    () => getEditingWindowStatus(startsAt, endsAt, isEnabled, nowTick),
    [startsAt, endsAt, isEnabled, nowTick]
  );

  if (!isEnabled || status.state === "missing_dates") {
    return null;
  }

  const hasValidStart =
    Boolean(startsAt) && !Number.isNaN(new Date(startsAt as string).getTime());

  return (
    <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5 space-y-2.5">
      <div className="flex items-center justify-between text-[11px] font-semibold text-ui-fg-muted">
        <span>{hasValidStart ? `Opens ${formatDate(startsAt)}` : "Open immediately"}</span>
        <span>Closes {formatDate(endsAt)}</span>
      </div>
      {hasValidStart && (
        <div className="relative h-2 w-full rounded-full bg-ui-surface-subtle overflow-hidden">
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-all duration-700 ${status.barClass}`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}
    </div>
  );
}
