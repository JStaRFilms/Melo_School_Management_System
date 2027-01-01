"use client";

import Link from "next/link";
import { useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { AlertTriangle, ChevronDown, History, Info } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { hasEffectiveCapability } from "@school/shared";
import { useAuth } from "@/AuthProvider";
import {
  formatLifecycleStatus,
  LifecycleEvents,
  LifecycleLoadMore,
  LifecyclePeriods,
  LifecycleStatusBadge,
} from "@/components/lifecycle/LifecycleHistory";
import {
  lifecycleDangerButton,
  lifecyclePrimaryButton,
} from "@/components/lifecycle/LifecycleContextFields";
import { StaffLifecycleActionModal } from "./StaffLifecycleActionModal";

const staff = api.functions.academic.academicSetup;

export function StaffLifecyclePanel({
  schoolId,
  userId,
  inWorkspace = false,
}: {
  schoolId: Id<"schools">;
  userId: Id<"users">;
  inWorkspace?: boolean;
}) {
  const { workspaceAccess } = useAuth();
  const allowed = hasEffectiveCapability(workspaceAccess, "staff.list.view");
  const profile = useQuery(
    staff.getStaffServiceProfile,
    allowed ? { schoolId, userId } : "skip",
  );
  const history = usePaginatedQuery(
    staff.getStaffServiceHistory,
    allowed ? { schoolId, userId } : "skip",
    { initialNumItems: 25 },
  );
  const periods = usePaginatedQuery(
    staff.getStaffServicePeriods,
    allowed ? { schoolId, userId } : "skip",
    { initialNumItems: 25 },
  );
  const [action, setAction] = useState<"depart" | "rehire">();
  const [saved, setSaved] = useState("");

  if (!allowed) return null;

  if (!profile) {
    return (
      <div
        role="status"
        className="rounded-xl border border-ui-border bg-ui-surface p-4 text-xs font-medium text-ui-fg-muted animate-pulse"
      >
        Loading service record...
      </div>
    );
  }

  const blockers =
    profile.status === "departed"
      ? profile.rehireBlockers
      : profile.departureBlockers;

  return (
    <section
      className="space-y-3.5 rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs"
      aria-label="Staff service"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h2 className="truncate text-sm font-bold text-ui-fg">
            {inWorkspace ? "Service record" : `${profile.name} · Service ${formatLifecycleStatus(profile.status)}`}
          </h2>
          {!inWorkspace && <p className="truncate text-xs text-ui-fg-muted">
            <span className="capitalize">{profile.role}</span> · {profile.email}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <LifecycleStatusBadge status={profile.status} />
          {profile.isArchived && (
            <span className="inline-flex items-center rounded-full bg-status-error-bg px-2 py-0.5 text-[11px] font-semibold text-status-error-fg ring-1 ring-inset ring-status-error-border">
              Archived
            </span>
          )}
        </div>
      </div>

      {(profile.canDepart || profile.canReviewRehire) && (
        <div className="flex flex-wrap gap-2">
          {profile.canDepart && (
            <button
              type="button"
              className={lifecycleDangerButton}
              disabled={blockers.length > 0}
              onClick={() => setAction("depart")}
            >
              Record departure
            </button>
          )}
          {profile.canReviewRehire && (
            <button
              type="button"
              className={lifecyclePrimaryButton}
              disabled={blockers.length > 0 || profile.isArchived}
              onClick={() => setAction("rehire")}
            >
              Review access and rehire
            </button>
          )}
        </div>
      )}

      {blockers.length > 0 && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-status-warning-fg" aria-hidden="true" />
            <span>Resolve these restrictions before continuing:</span>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-status-warning-fg">
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
          <p className="leading-relaxed text-status-warning-fg">
            Reassign class or subject links in{" "}
            <Link className="font-semibold underline underline-offset-2" href="/academic/classes">
              Classes
            </Link>{" "}
            and{" "}
            <Link className="font-semibold underline underline-offset-2" href="/academic/subjects">
              Subjects
            </Link>
            . Transfer leadership or direct reports in{" "}
            <Link className="font-semibold underline underline-offset-2" href="/admin">
              Admins
            </Link>
            .
          </p>
        </div>
      )}

      {profile.isArchived && (
        <div className="flex items-start gap-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg-muted">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted" aria-hidden="true" />
          <p className="leading-relaxed">
            Restore removes the archive restriction only. It does not rehire staff or override independent access restrictions.
          </p>
        </div>
      )}

      {saved && (
        <p
          role="status"
          className="rounded-lg border border-status-success-border bg-status-success-bg px-3 py-2 text-xs font-medium text-status-success-fg"
        >
          {saved}
        </p>
      )}

      <details className="group rounded-xl border border-ui-border bg-ui-surface-subtle">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-ui-fg hover:text-ui-fg">
          <span className="inline-flex items-center gap-2">
            <History className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
            Service periods and history
          </span>
          <ChevronDown
            className="h-4 w-4 text-ui-fg-muted transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-4 border-t border-ui-border px-3.5 py-3.5">
          <LifecyclePeriods
            periods={periods.results}
            events={history.results}
            inactive={profile.status === "departed"}
          />
          <LifecycleLoadMore
            status={periods.status}
            loadMore={periods.loadMore}
            label="Load older service periods"
          />
          <LifecycleEvents events={history.results} />
          <LifecycleLoadMore
            status={history.status}
            loadMore={history.loadMore}
            label="Load older service events"
          />
        </div>
      </details>

      {action && (
        <StaffLifecycleActionModal
          key={`${userId}-${action}`}
          profile={profile}
          inWorkspace={inWorkspace}
          schoolId={schoolId}
          action={action}
          onClose={() => setAction(undefined)}
          onSaved={() => {
            setAction(undefined);
            setSaved("Service change confirmed. Access at other schools is unchanged.");
          }}
        />
      )}
    </section>
  );
}
