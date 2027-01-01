"use client";

import type { Id } from "@school/convex/_generated/dataModel";
import { useActiveBranch } from "@/useActiveBranch";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowUpDown,
  Calendar,
  Clock,
  Plus,
} from "lucide-react";
import { MetricCard, PageHeader, WorkspacePanel, workspaceContentClass, workspacePrimaryClass } from "@school/ui";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { SessionTimelineCard } from "./components/SessionTimelineCard";
import { SessionCreationModal } from "./components/SessionCreationModal";
import type { SessionRecord } from "@/types";

type TimelineAuditEvent = {
  _id: string;
  eventType:
    | "session_dates_updated"
    | "term_dates_updated"
    | "term_activated"
    | "unused_timeline_deleted"
    | "production_timeline_repair";
  entityType: "session" | "term";
  entityName: string;
  actorUserId: string | null;
  actorName: string;
  actorLabel: string;
  createdAt: number;
};

function formatRelativeTime(timestamp: number) {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / (1000 * 60));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

function timelineEventLabel(eventType: TimelineAuditEvent["eventType"]) {
  switch (eventType) {
    case "session_dates_updated":
      return "Session dates updated";
    case "term_dates_updated":
      return "Term dates updated";
    case "term_activated":
      return "Active term changed";
    case "unused_timeline_deleted":
      return "Unused timeline deleted";
    case "production_timeline_repair":
      return "Timeline repaired";
  }
}

export default function SessionsPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return schoolId ? <SessionsPageContent key={schoolId} schoolId={schoolId} /> : null;
}

function SessionsPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const sessions = useQuery(
    "functions/academic/academicSetup:listSessions" as never,
    { schoolId } as never
  ) as SessionRecord[] | undefined;

  const auditEvents = useQuery(
    "functions/academic/academicSetup:listAcademicTimelineAuditEvents" as never,
    { schoolId } as never
  ) as TimelineAuditEvent[] | undefined;

  const updateSession = useMutation(
    "functions/academic/academicSetup:updateSession" as never
  );
  const archiveSession = useMutation(
    "functions/academic/academicSetup:archiveSession" as never
  );

  const [isNewSessionModalOpen, setIsNewSessionModalOpen] = useState(false);
  const [swappingSessionId, setSwappingSessionId] = useState<string | null>(null);
  const [justPromotedSessionId, setJustPromotedSessionId] = useState<string | null>(null);

  const activeSession = useMemo(
    () => sessions?.find((s) => s.isActive) ?? null,
    [sessions]
  );

  const otherSessions = useMemo(
    () => sessions?.filter((s) => !s.isActive) ?? [],
    [sessions]
  );

  // Track changes in active session to trigger the swap animation
  const prevActiveSessionId = useRef<string | null>(null);
  useEffect(() => {
    if (activeSession && prevActiveSessionId.current && prevActiveSessionId.current !== activeSession._id) {
      setJustPromotedSessionId(activeSession._id);
      const timer = setTimeout(() => {
        setJustPromotedSessionId(null);
      }, 3000);
      return () => clearTimeout(timer);
    }
    if (activeSession) {
      prevActiveSessionId.current = activeSession._id;
    }
  }, [activeSession]);

  const handleMakeActive = async (sessionId: string) => {
    setSwappingSessionId(sessionId);
    try {
      await updateSession({ schoolId, sessionId, isActive: true } as never);
      appToast.success("Active Session Swapped", {
        description: "The selected academic session is now live as the primary school calendar.",
      });
    } catch (err) {
      appToast.error("Activation Failed", {
        description: getUserFacingErrorMessage(err, "Failed to activate session"),
      });
    } finally {
      setSwappingSessionId(null);
    }
  };

  const handleArchive = async (sessionId: string) => {
    try {
      await archiveSession({ schoolId, sessionId } as never);
      appToast.success("Session Archived", {
        description: "The session has been moved to history.",
      });
    } catch (err) {
      appToast.error("Archive Failed", {
        description: getUserFacingErrorMessage(err, "Failed to archive session"),
      });
    }
  };

  if (sessions === undefined) {
    return (
      <main className={workspaceContentClass} aria-busy="true">
        <span className="sr-only" role="status">Loading sessions and terms…</span>
        <div aria-hidden="true" className="flex flex-col gap-3 motion-safe:animate-pulse sm:flex-row sm:justify-between">
          <div className="w-full max-w-xs space-y-2">
            <div className="h-3 w-20 rounded bg-ui-border" />
            <div className="h-8 w-48 max-w-full rounded bg-ui-border" />
            <div className="h-3 w-full rounded bg-ui-border" />
          </div>
          <div className="h-11 w-28 rounded-lg bg-ui-border" />
        </div>
        <div aria-hidden="true" className="grid grid-cols-1 gap-2.5 motion-safe:animate-pulse sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="space-y-2 rounded-xl border border-ui-border bg-ui-surface p-3">
              <div className="h-3 w-24 rounded bg-ui-border" />
              <div className="h-6 w-12 rounded bg-ui-border" />
            </div>
          ))}
        </div>
        <div aria-hidden="true" className="h-52 rounded-2xl border border-ui-border bg-ui-surface" />
      </main>
    );
  }

  return (
    <main className={workspaceContentClass}>
      <PageHeader
        tone="first-bell"
        eyebrow="Academics"
        title="Sessions and terms"
        description="Manage term dates and report card rules for each school year."
        actions={
          <button type="button" className={workspacePrimaryClass} onClick={() => setIsNewSessionModalOpen(true)}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            New session
          </button>
        }
      />
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <MetricCard compact label="Sessions" value={String(sessions.length)} />
        <MetricCard compact label="Current session" value={activeSession?.name ?? "None"} />
        <MetricCard compact label="Timeline changes" value={auditEvents ? String(auditEvents.length) : "—"} />
      </div>

      {sessions.length === 0 ? (
        <section className="space-y-4 rounded-2xl border border-dashed border-ui-border bg-ui-surface px-6 py-10 text-center sm:py-12">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-ui-surface-subtle text-ui-fg">
            <Calendar aria-hidden="true" className="h-5 w-5" />
          </div>
          <div className="mx-auto max-w-md space-y-1">
            <h2 className="text-base font-bold text-ui-fg">No academic sessions yet</h2>
            <p className="text-sm text-ui-fg-muted">
              Set up your first school year to configure term dates, student enrollment, and grading schedules.
            </p>
          </div>
          <button type="button" className={workspacePrimaryClass} onClick={() => setIsNewSessionModalOpen(true)}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            Create first session
          </button>
        </section>
      ) : (
        <>
          {activeSession && (
            <section
              key={`hero-slot-${activeSession._id}`}
              aria-labelledby="active-session-heading"
              className={`space-y-2.5 transition-all duration-700 ease-out ${
                justPromotedSessionId === activeSession._id
                  ? "animate-in slide-in-from-bottom-8 fade-in-0 duration-700"
                  : ""
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 px-1">
                <h2 id="active-session-heading" className="text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                  Active school calendar
                </h2>
                {justPromotedSessionId === activeSession._id && (
                  <span className="flex items-center gap-1 rounded-full bg-status-success-bg px-2 py-0.5 text-xs font-bold text-status-success-fg animate-in zoom-in-75 duration-300">
                    <ArrowUpDown aria-hidden="true" className="h-3 w-3 animate-spin" /> Swapped to active
                  </span>
                )}
              </div>
              <div
                className={`rounded-2xl transition-all duration-700 ${
                  justPromotedSessionId === activeSession._id ? "ring-4 ring-status-success-border" : ""
                }`}
              >
                <SessionTimelineCard
                  key={activeSession._id}
                  session={activeSession}
                  onMakeActive={handleMakeActive}
                  onArchive={handleArchive}
                  defaultExpanded={true}
                />
              </div>
            </section>
          )}

          {otherSessions.length > 0 && (
            <section aria-labelledby="session-history-heading" className="space-y-2.5">
              <h2 id="session-history-heading" className="px-1 text-xs font-bold uppercase tracking-wider text-ui-fg-muted">
                Academic year history ({otherSessions.length})
              </h2>
              {otherSessions.map((session) => (
                <div
                  key={session._id}
                  className={`transition-all duration-500 ${
                    swappingSessionId === session._id
                      ? "opacity-60 scale-[0.99] ring-2 ring-status-info-border animate-pulse"
                      : "animate-in slide-in-from-top-4 fade-in-0 duration-500"
                  }`}
                >
                  <SessionTimelineCard
                    session={session}
                    onMakeActive={handleMakeActive}
                    onArchive={handleArchive}
                    defaultExpanded={false}
                  />
                </div>
              ))}
            </section>
          )}

          {auditEvents && auditEvents.length > 0 && (
            <WorkspacePanel compact title="Timeline activity" description="Recent changes to session dates, term dates, and active terms.">
              <ul className="divide-y divide-ui-border border-t border-ui-border">
                {auditEvents.slice(0, 6).map((log) => (
                  <li
                    key={log._id}
                    className="flex flex-col gap-1 px-2.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 min-[721px]:px-[15px]"
                  >
                    <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                      <Clock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted sm:mt-0" />
                      <div className="min-w-0">
                        <p className="break-words text-xs font-semibold leading-snug text-ui-fg">
                          {timelineEventLabel(log.eventType)} ·{" "}
                          <span className="font-bold">{log.entityName}</span>
                        </p>
                        <p className="break-words text-xs text-ui-fg-muted">By {log.actorName || "Administrator"}</p>
                      </div>
                    </div>
                    <time dateTime={new Date(log.createdAt).toISOString()} className="shrink-0 pl-[26px] text-xs font-semibold text-ui-fg-muted sm:pl-0">
                      {formatRelativeTime(log.createdAt)}
                    </time>
                  </li>
                ))}
              </ul>
            </WorkspacePanel>
          )}
        </>
      )}

      <SessionCreationModal
        isOpen={isNewSessionModalOpen}
        onClose={() => setIsNewSessionModalOpen(false)}
      />
    </main>
  );
}
