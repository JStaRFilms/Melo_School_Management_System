"use client";

import { Calendar, MapPin, Archive, Clock } from "lucide-react";
import { StatusBadge, workspaceControlClass } from "@school/ui";

type EventRecord = {
  _id: string;
  title: string;
  description: string | null;
  location: string | null;
  startDate: number;
  endDate: number;
  isAllDay: boolean;
  createdAt: number;
};

interface EventCardProps {
  event: EventRecord;
  isSelected?: boolean;
  onSelect: () => void;
  onArchive: () => void;
  onReviewContribution?: () => void;
}

export function EventCard({
  event,
  isSelected,
  onSelect,
  onArchive,
  onReviewContribution,
}: EventCardProps) {
  const startDate = new Date(event.startDate);
  const endDate = new Date(event.endDate);

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString("en-NG", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString("en-NG", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  return (
    <article id={`event-${event._id}`}
      className={`min-w-0 rounded-lg border p-3 ${isSelected ? "border-ui-accent-fg bg-[color:var(--melo-nav-selected)]" : "border-ui-border bg-ui-surface"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold transition-colors ${
            isSelected ? "bg-ui-accent text-ui-accent-contrast shadow-sm" : "bg-ui-surface-subtle text-ui-fg-muted "
          }`}>
            <Calendar className="h-4 w-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-extrabold tracking-tight">
              <button type="button" aria-pressed={isSelected} onClick={onSelect}
                className="text-left text-ui-accent-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg">
                {event.title}
              </button>
            </h3>
            <div className="flex flex-col">
              <p className="text-[10px] font-black uppercase tracking-widest text-ui-fg-muted truncate flex items-center gap-1">
                <Clock className="h-3 w-3 opacity-60" />
                {event.isAllDay ? "All Day" : `${formatTime(startDate)} - ${formatTime(endDate)}`}
              </p>
              {event.location && (
                <p className="text-[10px] font-bold text-ui-fg-muted truncate flex items-center gap-1 mt-0.5">
                  <MapPin className="h-3 w-3" />
                  {event.location}
                </p>
              )}
            </div>
          </div>
        </div>
        
        <div className="shrink-0 text-right">
          <p className="font-display text-[11px] font-black tracking-tight text-ui-fg-muted bg-ui-surface-subtle px-2 py-1 rounded-md border border-ui-border">
            {formatDate(startDate)}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-ui-border pt-2.5">
        <div className="flex-1 min-w-0">
          <div className="mt-0.5 flex flex-wrap gap-1">
            <StatusBadge tone={event.endDate >= Date.now() ? "success" : "neutral"}
              label={event.endDate >= Date.now() ? "Upcoming" : "Past"} />
            {event.isAllDay && (
              <span className="inline-flex h-4 items-center px-1.5 rounded bg-ui-surface-subtle text-[8px] font-black uppercase tracking-widest text-ui-accent-fg">
                All Day
              </span>
            )}
          </div>
        </div>
        {onReviewContribution && <button type="button"
          className={workspaceControlClass}
          onClick={onReviewContribution}>School contribution</button>}
        <button
          type="button"
          onClick={onArchive}
          className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-status-error-border bg-status-error-bg px-2.5 text-xs font-bold text-status-error-fg hover:brightness-95"
        >
          <Archive className="h-2.5 w-2.5 opacity-60" />
          Archive
        </button>
      </div>
    </article>
  );
}
