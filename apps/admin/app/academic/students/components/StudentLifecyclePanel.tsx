"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronDown,
  History,
  Info,
} from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage, hasEffectiveCapability } from "@school/shared";
import { workspaceIdentityLinkClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import {
  formatLifecycleStatus,
  LifecycleEvents,
  LifecycleLoadMore,
  LifecyclePeriods,
  LifecycleStatusBadge,
} from "@/components/lifecycle/LifecycleHistory";
import {
  lifecycleButton,
  lifecycleDangerButton,
  lifecyclePrimaryButton,
  lifecycleWarningButton,
} from "@/components/lifecycle/LifecycleContextFields";
import {
  StudentLifecycleActionModal,
  studentActionLabels,
  type StudentLifecycleProfile,
} from "./StudentLifecycleActionModal";

const enrollment = api.functions.academic.studentEnrollment;
type Action = FunctionArgs<typeof enrollment.transitionStudentEnrollment>["action"];

export function studentLifecycleActions(
  status: StudentLifecycleProfile["enrollmentStatus"],
  archived = false,
): Action[] {
  if (archived) return [];
  if (status === "active") return ["suspend", "withdraw"];
  if (status === "suspended") return ["reinstate", "withdraw"];
  if (status === "withdrawn") return ["re_enrol"];
  return [];
}

function actionButtonClass(action: Action) {
  if (action === "withdraw") return lifecycleDangerButton;
  if (action === "suspend") return lifecycleWarningButton;
  return lifecyclePrimaryButton;
}

export function StudentLifecyclePanel({
  profile,
  historyOpen = false,
}: {
  profile: StudentLifecycleProfile;
  /** Expand enrollment periods and history on first render. */
  historyOpen?: boolean;
}) {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const allowed = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage");
  const [action, setAction] = useState<Action>();
  const [saved, setSaved] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionError, setCorrectionError] = useState("");
  const cancelGraduation = useMutation(enrollment.cancelStudentGraduation);

  return (
    <section
      className="space-y-3.5 rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs"
      aria-label="Student enrollment"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            Enrollment: {formatLifecycleStatus(profile.enrollmentStatus)}
          </h2>
        </div>
        <LifecycleStatusBadge status={profile.enrollmentStatus} />
      </div>

      {allowed && profile.enrollmentStatus !== "transferred_out" && (
        <StudentTransitionControls profile={profile} onAction={setAction} />
      )}

      {saved && (
        <p
          role="status"
          className="rounded-lg border border-status-success-border bg-status-success-bg px-3 py-2 text-xs font-medium text-status-success-fg"
        >
          {saved}
        </p>
      )}

      {profile.enrollmentStatus === "transferred_out" ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg">
          <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted" aria-hidden="true" />
          <div className="space-y-1.5">
            <p className="leading-relaxed">
              Read-only source-school record. The source account remains archived. Use the transfer workflow for any reversal.
            </p>
            <Link
              className={`${workspaceIdentityLinkClass} inline-flex min-h-11 items-center font-semibold`}
              href="/academic/students/transfers"
            >
              Open transfer workflow
            </Link>
          </div>
        </div>
      ) : (
        profile.enrollmentStatus !== "active" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg-muted">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-ui-fg-muted" aria-hidden="true" />
            <p className="leading-relaxed">
              Profile and family contacts remain editable. Class placement and subjects can only change through a reviewed return. Released reports and existing bills stay accessible.
            </p>
          </div>
        )
      )}

      {profile.enrollmentStatus === "graduated" && (
        <div className="space-y-2.5 rounded-xl border border-ui-border bg-[color:var(--melo-nav-selected)] p-3 text-xs text-ui-fg">
          <p className="leading-relaxed">
            Ordinary re-enrollment is unavailable for graduated students. If this graduation was recorded by mistake, use the guarded correction below.
          </p>
          {allowed && profile.graduatingSessionId && (
            <button
              type="button"
              className={lifecycleButton}
              onClick={() => {
                setCorrectionError("");
                setCorrecting(true);
              }}
            >
              Correct recorded graduation
            </button>
          )}
        </div>
      )}

      {allowed && (
        <StudentEnrollmentHistory
          studentId={profile._id}
          inactive={profile.enrollmentStatus !== "active"}
          defaultOpen={historyOpen}
        />
      )}

      <ConfirmationModal
        isOpen={correcting}
        onClose={() => setCorrecting(false)}
        title={`Correct graduation for ${profile.displayName}`}
        description={`Corrects the matching graduation in ${profile.graduatingSessionName ?? "the recorded session"}. This is not ordinary re-enrollment; later departures and transfers cannot be reversed here.`}
        confirmLabel="Correct mistaken graduation"
        isLoading={correctionBusy}
        onConfirm={() => {
          if (!profile.graduatingSessionId || correctionBusy) return;
          setCorrectionBusy(true);
          void cancelGraduation({
            schoolId,
            studentId: profile._id,
            sessionId: profile.graduatingSessionId,
          })
            .then(() => {
              setCorrecting(false);
              setSaved("Graduation correction confirmed.");
            })
            .catch((err) =>
              setCorrectionError(
                getUserFacingErrorMessage(err, "The current graduation cannot be corrected."),
              ),
            )
            .finally(() => setCorrectionBusy(false));
        }}
      >
        {correctionError && (
          <p
            role="alert"
            className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-fg"
          >
            {correctionError}
          </p>
        )}
      </ConfirmationModal>

      {action && schoolId && (
        <StudentLifecycleActionModal
          schoolId={schoolId}
          key={action}
          profile={profile}
          action={action}
          onClose={() => setAction(undefined)}
          onSaved={() => {
            setAction(undefined);
            setSaved("Enrollment change confirmed. The profile stays open with the refreshed status.");
          }}
        />
      )}
    </section>
  );
}

export function StudentEnrollmentHistory({
  studentId,
  inactive,
  defaultOpen = false,
}: {
  studentId: Id<"students">;
  inactive: boolean;
  defaultOpen?: boolean;
}) {
  const { workspaceAccess } = useAuth();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const allowed = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage");
  const history = usePaginatedQuery(
    enrollment.getStudentEnrollmentHistory,
    allowed && schoolId ? { schoolId, studentId } : "skip",
    { initialNumItems: 25 },
  );
  const periods = usePaginatedQuery(
    enrollment.getStudentEnrollmentPeriods,
    allowed && schoolId ? { schoolId, studentId } : "skip",
    { initialNumItems: 25 },
  );

  if (!allowed) return null;

  return (
    <details open={defaultOpen} className="group rounded-xl border border-ui-border bg-ui-surface-subtle">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-ui-fg hover:text-ui-fg">
        <span className="inline-flex items-center gap-2">
          <History className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
          Enrollment periods and history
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
          inactive={inactive}
        />
        <LifecycleLoadMore
          status={periods.status}
          loadMore={periods.loadMore}
          label="Load older periods"
        />
        <LifecycleEvents events={history.results} />
        <LifecycleLoadMore
          status={history.status}
          loadMore={history.loadMore}
          label="Load older enrollment events"
        />
      </div>
    </details>
  );
}

function StudentTransitionControls({
  profile,
  onAction,
}: {
  profile: StudentLifecycleProfile;
  onAction: (action: Action) => void;
}) {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const pilot = useQuery(
    api.functions.academic.transfers.getTransferPilotAccess,
    schoolId ? { schoolId } : "skip",
  );
  const transfers = useQuery(
    api.functions.academic.transfers.getStudentTransferHistory,
    pilot?.allowed && schoolId ? { schoolId, studentId: profile._id } : "skip",
  );
  const pendingTransfer = transfers?.some(
    (t) => t.status === "initiated" || t.status === "source_released",
  );
  const actions = studentLifecycleActions(profile.enrollmentStatus);

  if (actions.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <button
            key={action}
            type="button"
            className={actionButtonClass(action)}
            disabled={Boolean(pendingTransfer) || Boolean(pilot?.allowed && !transfers)}
            onClick={() => onAction(action)}
          >
            {studentActionLabels[action]}
          </button>
        ))}
      </div>
      {pendingTransfer && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Resolve the open transfer before changing enrollment.{" "}
            <Link className="font-semibold underline underline-offset-2" href="/academic/students/transfers">
              Open transfer workbench
            </Link>
          </span>
        </div>
      )}
    </div>
  );
}
