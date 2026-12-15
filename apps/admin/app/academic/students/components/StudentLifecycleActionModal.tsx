"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { AlertCircle } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import {
  LifecycleContextFields,
  lifecycleInput,
  validLifecycleDay,
} from "@/components/lifecycle/LifecycleContextFields";
import { LifecycleStatusBadge } from "@/components/lifecycle/LifecycleHistory";

const enrollment = api.functions.academic.studentEnrollment;
type Transition = FunctionArgs<typeof enrollment.transitionStudentEnrollment>;
export type StudentLifecycleProfile = FunctionReturnType<typeof enrollment.getStudentProfile>;
export const studentActionLabels = {
  suspend: "Suspend",
  withdraw: "Withdraw",
  reinstate: "Reinstate",
  re_enrol: "Re-enroll",
} as const;

export function StudentLifecycleActionModal({
  schoolId,
  profile,
  action,
  onClose,
  onSaved,
}: {
  schoolId: Id<"schools">;
  profile: StudentLifecycleProfile;
  action: Transition["action"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const returning = action === "reinstate" || action === "re_enrol";
  const classes = useQuery(api.functions.academic.academicSetup.listClasses, { schoolId });
  const sessions = useQuery(api.functions.academic.academicSetup.listSessions, { schoolId });
  const activeSession = sessions?.find((session) => session.isActive);
  const terms = useQuery(
    api.functions.academic.academicSetup.listTermsBySession,
    activeSession ? { schoolId, sessionId: activeSession._id } : "skip",
  );
  const [chosenClass, setChosenClass] = useState<Id<"classes">>();
  const classId = chosenClass ?? classes?.find((c) => c._id === profile.classId)?._id;
  const context = useQuery(
    enrollment.getStudentEnrollmentReturnContext,
    classId ? { schoolId, studentId: profile._id, classId } : "skip",
  );
  const subjects = useQuery(
    api.functions.academic.academicSetup.getClassSubjects,
    returning && classId ? { schoolId, classId } : "skip",
  );
  const [subjectIds, setSubjectIds] = useState<Id<"subjects">[]>([]);
  const [confirmedSessionId, setConfirmedSessionId] = useState<Id<"academicSessions"> | null>(null);
  const confirmed = Boolean(context?.sessionId && confirmedSessionId === context.sessionId);
  const [reason, setReason] = useState("");
  const [correction, setCorrection] = useState(false);
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const attempt = useRef<{ intent: string; args: Transition }>();
  const transition = useMutation(enrollment.transitionStudentEnrollment);

  const valid =
    reason.trim().length > 0 &&
    validLifecycleDay(correction, day) &&
    (!returning || Boolean(context?.sessionId && classId && subjects && confirmed));

  const submit = async () => {
    if (busy || stale || !valid) return;
    const draft = {
      schoolId,
      studentId: profile._id,
      action,
      reason: reason.trim(),
      ...(correction ? { effectiveDay: day } : {}),
      ...(returning && classId && context?.sessionId
        ? { placement: { confirmed, classId, sessionId: context.sessionId, subjectIds } }
        : {}),
    };
    const intent = JSON.stringify(draft);
    // A lost response may already have committed. An unchanged retry keeps its original revision and key.
    if (attempt.current?.intent !== intent) {
      attempt.current = {
        intent,
        args: {
          ...draft,
          expectedRevision: profile.enrollmentRevision,
          operationKey: crypto.randomUUID(),
        },
      };
    }
    setBusy(true);
    setError("");
    try {
      await transition(attempt.current.args);
      appToast.success("Enrollment change confirmed");
      onSaved();
    } catch (err) {
      const message = getUserFacingErrorMessage(
        err,
        "Could not save this enrollment change. Retry or review the current record.",
      );
      setError(message);
      appToast.error(message);
      if (/stale|conflict|changed|revision/i.test(message)) setStale(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmationModal
      isOpen
      onClose={onClose}
      onConfirm={() => void submit()}
      title={`${studentActionLabels[action]} ${profile.displayName}`}
      description={
        returning
          ? "Opens a new enrollment period on this student record. Review the current class and subject selections below."
          : "Closes active participation and removes this student from active rosters. Released reports and existing bills stay available in Portal."
      }
      confirmLabel={studentActionLabels[action]}
      confirmVariant={returning ? "primary" : action === "suspend" ? "warning" : "danger"}
      isLoading={busy}
      confirmDisabled={!valid || stale}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-ui-border bg-ui-surface-subtle px-3 py-2 text-xs">
          <span className="font-medium text-ui-fg-muted">Current status</span>
          <LifecycleStatusBadge status={profile.enrollmentStatus} />
        </div>

        <LifecycleContextFields
          sessionName={context?.sessionName ?? activeSession?.name}
          termName={context?.termName ?? terms?.find((term) => term.isActive)?.name}
          reason={reason}
          onReasonChange={setReason}
          correction={correction}
          onCorrectionChange={setCorrection}
          effectiveDay={day}
          onDayChange={setDay}
          disabled={busy}
        />

        {returning && (
          <fieldset
            disabled={busy}
            className="space-y-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-3.5 text-sm"
          >
            <legend className="px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
              Review return placement
            </legend>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-ui-fg">Return class</span>
              <select
                className={lifecycleInput}
                value={classId ?? ""}
                onChange={(e) => {
                  setChosenClass(classes?.find((c) => c._id === e.target.value)?._id);
                  setSubjectIds([]);
                  setConfirmedSessionId(null);
                }}
              >
                <option value="">Choose a class</option>
                {classes?.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            {!context?.sessionId && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs text-status-error-fg"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  An active academic session is required before returning this student. Check Academic Setup first.
                </span>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs text-ui-fg-muted">
                Select subjects for the current session. Previous subjects are not restored automatically.
              </p>

              {classId && subjects === undefined && (
                <p role="status" className="text-xs text-ui-fg-muted">
                  Loading class subjects...
                </p>
              )}

              {subjects && subjects.length > 0 && (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {subjects.map((subject) => (
                    <label
                      key={subject.subjectId}
                      className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-xs font-medium text-ui-fg hover:bg-ui-surface-subtle"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-ui-border text-brand-primary focus:ring-brand-primary"
                        checked={subjectIds.includes(subject.subjectId)}
                        onChange={(e) => {
                          setSubjectIds(
                            e.target.checked
                              ? [...subjectIds, subject.subjectId]
                              : subjectIds.filter((id) => id !== subject.subjectId),
                          );
                          setConfirmedSessionId(null);
                        }}
                      />
                      <span>{subject.subjectName}</span>
                    </label>
                  ))}
                </div>
              )}

              {subjects?.length === 0 && (
                <p className="text-xs text-ui-fg-muted">
                  This class has no configured subjects yet.
                </p>
              )}
            </div>

            <label className="flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg border border-ui-border bg-ui-surface px-3 py-2.5 text-xs font-medium text-ui-fg">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-ui-border text-brand-primary focus:ring-brand-primary"
                checked={confirmed}
                onChange={(e) =>
                  setConfirmedSessionId(
                    e.target.checked && context?.sessionId ? context.sessionId : null,
                  )
                }
              />
              <span>I reviewed this class and subject selection for the current session.</span>
            </label>
          </fieldset>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-fg"
          >
            {error}
          </p>
        )}

        {stale && (
          <p
            role="alert"
            className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs font-medium text-status-warning-fg"
          >
            This student&apos;s enrollment changed while the dialog was open. Close and reopen to review the updated record.
          </p>
        )}
      </div>
    </ConfirmationModal>
  );
}
