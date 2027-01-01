"use client";

import { useDeferredValue, useMemo, useRef, useState, useEffect } from "react";
import { useActiveBranch } from "@/useActiveBranch";
import { useMutation, useQuery } from "convex/react";
import { Search } from "lucide-react";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { MetricCard, PageHeader, WorkspaceDialog, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { EventCard } from "./components/EventCard";
import { EventCreationForm } from "./components/EventCreationForm";
import { EventEditForm } from "./components/EventEditForm";
import { EventContributionReview } from "./components/EventContributionReview";
import { useIsMobile } from "@/hooks/useIsMobile";

const calendarGridClass = "grid min-w-0 items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]";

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

function toTimestamp(value: string, isEnd = false, isAllDay = false) {
  const normalized = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const [year, month, day] = normalized.split("-").map(Number);
    const timestamp = new Date(
      year,
      month - 1,
      day,
      isAllDay && isEnd ? 23 : 0,
      isAllDay && isEnd ? 59 : 0,
      0,
      0
    ).getTime();
    return timestamp;
  }

  const timestamp = new Date(normalized).getTime();
  if (Number.isNaN(timestamp)) {
    throw new Error("Enter a valid event date and time");
  }
  return timestamp;
}

export default function EventsPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <EventsPageContent key={schoolId} schoolId={schoolId} /> : null;
}

function EventsPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const { workspaceAccess } = useAuth();
  const canSendParentEmails = hasEffectiveCapability(workspaceAccess, "comms.parents.send");
  const commsSettings = useQuery(
    api.functions.academic.schoolBranding.getSchoolCommsSettings,
    schoolId && canSendParentEmails ? { schoolId } : "skip",
  );
  const events = useQuery(api.functions.academic.events.listEvents, { schoolId });
  
  const createEvent = useMutation("functions/academic/events:createEvent" as never);
  const updateEvent = useMutation("functions/academic/events:updateEvent" as never);
  const archiveEvent = useMutation("functions/academic/events:archiveEvent" as never);

  const [search, setSearch] = useState("");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const [busyState, setBusyState] = useState<"create" | "update" | "archive" | null>(null);

  const archiveResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<EventRecord | null>(null);
  const [contributionTarget, setContributionTarget] = useState<{ schoolId: Id<"schools">; event: { _id: Id<"schoolEvents">; title: string } }>();
  const canReviewContributions = canSendParentEmails && hasEffectiveCapability(workspaceAccess, "finance.reports.view");

  const showNotice = (notice: { tone: "success" | "error"; title?: string; message: string }) => {
    const title = notice.title ?? (notice.tone === "success" ? "Success" : "Something went wrong");

    if (notice.tone === "success") {
      appToast.success(title, { description: notice.message });
      return;
    }

    appToast.error(title, { description: notice.message });
  };

  const deferredSearch = useDeferredValue(search);
  
  const selectedEvent = useMemo(() => 
    events?.find((e) => e._id === selectedEventId) ?? null,
  [events, selectedEventId]);

  // Handle auto-scroll to selected card on mobile
  useEffect(() => {
    if (selectedEventId && isMobile) {
      const scrollTimer = setTimeout(() => {
        const element = document.getElementById(`event-${selectedEventId}`);
        if (element) {
          const yOffset = -120; // Positions the card comfortably above the sheet
          const y = element.getBoundingClientRect().top + window.scrollY + yOffset;
          window.scrollTo({ top: y, behavior: "smooth" });
        }
      }, 100);
      return () => clearTimeout(scrollTimer);
    }
  }, [isMobile, selectedEventId]);

  const filteredEvents = useMemo(() => {
    if (!events) return [];
    const query = deferredSearch.trim().toLowerCase();
    
    let result = events;
    if (query) {
      result = result.filter(
        (e) => 
          e.title.toLowerCase().includes(query) || 
          e.location?.toLowerCase().includes(query) ||
          e.description?.toLowerCase().includes(query)
      );
    }
    
    // Sort by start date (upcoming first)
    return [...result].sort((a, b) => a.startDate - b.startDate);
  }, [deferredSearch, events]);

  const stats = useMemo(() => {
    if (!events) return { total: 0, upcoming: 0 };
    const now = Date.now();
    return {
      total: events.length,
      upcoming: events.filter((e) => e.endDate >= now).length,
    };
  }, [events]);

  const handleCreate = async (data: {
    title: string;
    location: string | null;
    startDate: string;
    endDate: string;
    description: string | null;
    isAllDay: boolean;
    parentNotification?: { enabled: boolean; scheduledFor?: number };
  }) => {
    setBusyState("create");
    try {
      await createEvent({
        schoolId,
        ...data,
        startDate: toTimestamp(data.startDate, false, data.isAllDay),
        endDate: toTimestamp(data.endDate, true, data.isAllDay),
      } as never);
      showNotice({
        tone: "success",
        title: "Event Created",
        message: data.parentNotification?.enabled
          ? `${data.title} added to calendar and parent email notification queued.`
          : `${data.title} added to calendar.`,
      });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Creation Failed",
        message: getUserFacingErrorMessage(err, "Failed to schedule event.")
      });
    } finally {
      setBusyState(null);
    }
  };

  const handleUpdate = async (id: string, data: {
    title: string;
    location: string | null;
    startDate: string;
    endDate: string;
    description: string | null;
    isAllDay: boolean;
    parentNotification?: { enabled: boolean; scheduledFor?: number };
  }) => {
    setBusyState("update");
    try {
      await updateEvent({
        schoolId,
        eventId: id,
        ...data,
        startDate: toTimestamp(data.startDate, false, data.isAllDay),
        endDate: toTimestamp(data.endDate, true, data.isAllDay),
      } as never);
      showNotice({
        tone: "success",
        title: "Record Updated",
        message: data.parentNotification?.enabled
          ? "Event changes saved and parent email notification queued."
          : "Event changes saved successfully.",
      });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Update Failed",
        message: getUserFacingErrorMessage(err, "Failed to save changes.")
      });
    } finally {
      setBusyState(null);
    }
  };

  const handleArchive = async (id: string) => {
    const event = events?.find(e => e._id === id);
    if (!event) return;

    const confirmed = await new Promise<boolean>((resolve) => {
      archiveResolverRef.current = resolve;
      setArchiveTarget(event);
    });
    archiveResolverRef.current = null;
    setArchiveTarget(null);
    if (!confirmed) return;

    setBusyState("archive");
    try {
      await archiveEvent({ schoolId, eventId: id } as never);
      if (selectedEventId === id) setSelectedEventId(null);
      showNotice({ tone: "success", title: "Event Archived", message: "Removed from live calendar." });
    } catch (err) {
      showNotice({
        tone: "error",
        title: "Archive Failed",
        message: getUserFacingErrorMessage(err, "Failed to deactivate record.")
      });
    } finally {
      setBusyState(null);
    }
  };

  if (events === undefined) {
    return (
      <main className={workspaceContentClass} aria-busy="true">
        <span className="sr-only" role="status">Loading events…</span>
        <div aria-hidden="true" className={`${calendarGridClass} motion-safe:animate-pulse`}>
          <div className="w-full max-w-xs space-y-2">
            <div className="h-3 w-24 rounded bg-ui-border" />
            <div className="h-8 w-56 max-w-full rounded bg-ui-border" />
            <div className="h-3 w-full rounded bg-ui-border" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {[0, 1].map((index) => (
              <div key={index} className="space-y-2 rounded-xl border border-ui-border bg-ui-surface p-3">
                <div className="h-3 w-20 max-w-full rounded bg-ui-border" />
                <div className="h-6 w-10 rounded bg-ui-border" />
              </div>
            ))}
          </div>
        </div>
        <div aria-hidden="true" className={`${calendarGridClass} motion-safe:animate-pulse`}>
          <div className="rounded-xl border border-ui-border bg-ui-surface p-3.5">
            <div className="h-11 max-w-xs rounded-lg bg-ui-surface-subtle" />
            <div className="mt-3 space-y-2">
              <div className="h-20 rounded-lg bg-ui-surface-subtle" />
              <div className="h-20 rounded-lg bg-ui-surface-subtle" />
            </div>
          </div>
          <div className="h-64 rounded-xl border border-ui-border bg-ui-surface" />
        </div>
      </main>
    );
  }

  const formContext = {
    schoolId,
    schoolName: commsSettings?.schoolName ?? "Your school",
    timezone: commsSettings?.timezone ?? "Africa/Lagos",
    defaultReleaseTime: commsSettings?.defaultReleaseTime ?? "08:00",
    canSendParentEmails,
  };
  const editActions = {
    onUpdate: handleUpdate,
    onArchive: handleArchive,
    onClose: () => setSelectedEventId(null),
    isSaving: busyState === "update",
    isArchiving: busyState === "archive",
  };

  return (
    <main className={workspaceContentClass}>
      <div className={calendarGridClass}>
        <PageHeader tone="first-bell" eyebrow="Academics / Calendar" title="Events and calendar"
          description="Add an event or select one from the calendar to edit it." />
        <div className="grid grid-cols-2 gap-2.5">
          <MetricCard compact label="Total events" value={String(stats.total)} />
          <MetricCard compact label="Upcoming" value={String(stats.upcoming)} />
        </div>
      </div>

      <div className={calendarGridClass}>
        <WorkspacePanel compact headingTone="hero" title="School calendar">
          <div className="space-y-3 border-t border-ui-border p-3.5">
            <div className="relative sm:max-w-xs">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ui-fg-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search events"
                placeholder="Search events"
                className={`${workspaceInputClass} pl-9`}
              />
            </div>

            {filteredEvents.length === 0 ? (
              <p className="rounded-lg border border-dashed border-ui-border p-4 text-sm text-ui-fg-muted">
                {search ? "No events match your search." : "No events on the calendar yet."}
              </p>
            ) : (
              <ul className="grid gap-2">
                {filteredEvents.map((event) => (
                  <li key={event._id} className="min-w-0">
                    <EventCard
                      event={event}
                      isSelected={selectedEventId === event._id}
                      onSelect={() => setSelectedEventId(event._id)}
                      onArchive={() => handleArchive(event._id)}
                      onReviewContribution={canReviewContributions ? () => setContributionTarget({ schoolId, event }) : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </WorkspacePanel>
        {(!selectedEvent || !isMobile) && (
          <aside className={`min-w-0 lg:sticky lg:top-4 ${selectedEvent ? "hidden lg:block" : ""}`}>
            {selectedEvent ? (
              <EventEditForm {...formContext} {...editActions} event={selectedEvent} />
            ) : (
              <EventCreationForm {...formContext} onProvision={handleCreate} isSubmitting={busyState === "create"} />
            )}
          </aside>
        )}
      </div>

      {canReviewContributions && contributionTarget && contributionTarget.schoolId === schoolId && (
        <EventContributionReview key={`${schoolId}:${contributionTarget.event._id}`} schoolId={contributionTarget.schoolId}
          event={contributionTarget.event} timezone={formContext.timezone} onClose={() => setContributionTarget(undefined)} />
      )}
      {selectedEvent && isMobile && (
        <WorkspaceDialog title="Edit event" description={selectedEvent.title} onClose={editActions.onClose} placement="right">
          <EventEditForm {...formContext} {...editActions} event={selectedEvent} variant="sheet" />
        </WorkspaceDialog>
      )}
      {archiveTarget && (
        <WorkspaceDialog title={`Archive ${archiveTarget.title}?`}
          description="The event will be removed from the calendar and kept in the audit history."
          onClose={() => archiveResolverRef.current?.(false)}>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={workspaceControlClass} onClick={() => archiveResolverRef.current?.(false)}>Keep event</button>
            <button type="button" className="min-h-11 rounded-lg border border-status-error-border bg-status-error-bg px-3 text-xs font-extrabold text-status-error-fg hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-error-fg"
              onClick={() => archiveResolverRef.current?.(true)}>Archive event</button>
          </div>
        </WorkspaceDialog>
      )}
    </main>
  );
}
