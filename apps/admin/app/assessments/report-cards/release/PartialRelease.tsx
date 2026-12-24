"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import { WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatDateTimeInTimezone } from "@/commsSchedule";

const { previewPartialClassRelease, publishReadyClassReports } = api.functions.academic.resultPartialRelease;
export type PartialReleasePreview = FunctionReturnType<typeof previewPartialClassRelease>;
type Preview = PartialReleasePreview;
export type ReleaseTuple = Omit<FunctionArgs<typeof previewPartialClassRelease>, "studentIds">;
type PublishArgs = FunctionArgs<typeof publishReadyClassReports>;

// Keep the acknowledgement in step with the server contract without bundling Convex server code.
const confirmation = "I reviewed the selected reports and understand that publishing makes them visible to these families now.";

export const waveStatuses = {
  published: { label: "Published", tone: "success", borderStyle: "solid" },
  ready_to_publish: { label: "Ready to publish", tone: "info", borderStyle: "solid" },
  pending: { label: "Pending", tone: "warning", borderStyle: "dashed" },
  excluded: { label: "Excluded", tone: "neutral", borderStyle: "dotted" },
} as const;

export function usePartialReleasePreview(args: FunctionArgs<typeof previewPartialClassRelease> | null) {
  const schoolId = args?.schoolId;
  const classId = args?.classId;
  const sessionId = args?.sessionId;
  const termId = args?.termId;
  const releaseKind = args?.releaseKind;
  const studentIds = args?.studentIds;
  const requests = useMemo((): RequestForQueries => {
    if (!schoolId || !classId || !sessionId || !termId) return {};
    return { preview: { query: previewPartialClassRelease, args: { schoolId, classId, sessionId, termId,
      ...(releaseKind ? { releaseKind } : {}), ...(studentIds ? { studentIds } : {}) } } };
  }, [schoolId, classId, sessionId, termId, releaseKind, studentIds]);
  return useQueries(requests).preview as Preview | Error | undefined;
}

export function ReleaseWaveHistory({ waves, timeZone }: { waves: Preview["waves"]; timeZone: string }) {
  if (!waves.length) return null;
  return <WorkspacePanel compact title="Release waves history">
    <ol className="divide-y divide-ui-border border-t border-ui-border">
      {waves.map(wave => <li key={wave.waveNumber} className="space-y-1 px-3.5 py-3 text-xs">
        <p className="font-extrabold">Wave {wave.waveNumber}</p>
        <p>{wave.releasedByName ?? "Staff member"} · <time dateTime={new Date(wave.releasedAt).toISOString()}>
          {formatDateTimeInTimezone(wave.releasedAt, timeZone)}
        </time></p>
        <p className="text-ui-fg-muted">{wave.publishedCount} published · {wave.remainPendingCount} still unpublished after this wave</p>
      </li>)}
    </ol>
  </WorkspacePanel>;
}

export function PublishWaveDialog({ scope, studentIds, contextLabel, canPublish, incompleteExams, onClose, onRefresh, onPublished }: {
  scope: ReleaseTuple;
  studentIds: PublishArgs["studentIds"];
  contextLabel: string;
  canPublish: boolean;
  incompleteExams: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onPublished: (result: FunctionReturnType<typeof publishReadyClassReports>) => void;
}) {
  const preview = usePartialReleasePreview({ ...scope, studentIds });
  const publish = useMutation(publishReadyClassReports);
  const [checkedReview, setCheckedReview] = useState<string>();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [rejection, setRejection] = useState<"stale" | "rejected">();
  const [attempt, setAttempt] = useState<{ args: PublishArgs; review: Preview }>();
  const inFlight = useRef(false);
  const current = preview instanceof Error ? undefined : preview;
  const review = attempt?.review ?? current;
  const waveNumber = (review?.waves.at(-1)?.waveNumber ?? 0) + 1;
  const allReady = !!current && current.counts.publishNowCount === studentIds.length;
  const reviewIdentity = current ? `${current.reviewedKey}:${incompleteExams}` : undefined;
  const reviewChanged = !!checkedReview && reviewIdentity !== checkedReview;
  const needsRefresh = !!rejection || (!attempt && (reviewChanged || preview instanceof Error || (!!current && !allReady)));
  const canSend = canPublish && !pending && !needsRefresh && (attempt ||
    (allReady && !current?.unavailableReason && !!checkedReview));

  async function submit() {
    if (!canSend || inFlight.current) return;
    const request = attempt ?? (current && { review: current, args: {
      ...scope, studentIds, reviewedKey: current.reviewedKey, idempotencyKey, confirmation,
    } });
    if (!request) return;
    inFlight.current = true;
    setAttempt(request);
    setPending(true);
    try {
      const result = await publish(request.args);
      onPublished(result);
    } catch (error) {
      // A server rejection guarantees no write. An unclear outcome can replay this exact request.
      const message = error instanceof ConvexError ? error.data : error instanceof Error ? error.message : null;
      if (typeof message === "string" && /changed since review|review the class again|no certified reports are ready/i.test(message)) {
        setRejection("stale");
        setAttempt(undefined);
      } else if (error instanceof ConvexError) {
        setRejection("rejected");
        setAttempt(undefined);
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <WorkspaceDialog title={review ? `Publish selected reports (Wave ${waveNumber})` : "Publish selected reports"}
    description={contextLabel} onClose={onClose} closeDisabled={pending}>
    <div className="space-y-4 text-sm">
      {review && <>
        <p><strong>{review.counts.publishNowCount}</strong> {review.counts.publishNowCount === 1 ? "report" : "reports"} to publish now. <strong>{review.counts.remainPendingCount}</strong> will remain unpublished after this wave.</p>
        <ul aria-label="Reports to publish" className="divide-y divide-ui-border rounded-lg border border-ui-border px-3">
          {review.rows.filter(row => studentIds.includes(row.studentId)).map(row => <li key={row.studentId} className="flex flex-wrap justify-between gap-1 py-2">
            <span className="font-semibold">{row.name}</span>
            <span className="text-xs text-ui-fg-muted">{row.admissionNumber}</span>
          </li>)}
        </ul>
        <p className="text-ui-fg-muted">Families can see the published reports right away. This wave does not send emails.</p>
        {incompleteExams && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">Some exam scores are blank. This wave publishes the selected full-term reports as certified.</p>}
      </>}
      {pending ? <p role="status">Checking publication…</p>
        : !canPublish ? <p role="alert">Publishing is no longer available for this class.</p>
        : rejection === "rejected" ? <p role="alert" className="text-status-error-fg">This wave wasn’t published. Check the release status and review your selection again.</p>
        : rejection === "stale" || (!attempt && (reviewChanged || (current && !allReady))) ? <p role="alert" className="text-status-error-fg">
          The reports or release status changed. Refresh the roster and review your selection again before publishing.
        </p> : attempt ? <p role="alert" className="text-status-warning-fg">We couldn’t confirm whether this wave was published. Check again to confirm or finish publishing the same reports.</p>
        : preview instanceof Error ? <p role="alert" className="text-status-error-fg">Couldn’t load the release review. Refresh the roster and try again.</p>
        : !current ? <p role="status">Checking the selected reports…</p>
        : current.unavailableReason ? <p role="alert">{current.unavailableReason}</p>
        : <label className="flex min-h-11 items-center gap-3 font-semibold">
          <input type="checkbox" className="accent-ui-accent" checked={!!checkedReview && !reviewChanged} disabled={pending}
            onChange={event => setCheckedReview(event.target.checked ? reviewIdentity : undefined)} />
          {confirmation}
        </label>}
      <div className="flex flex-wrap gap-2">
        {needsRefresh ? <button type="button" className={workspaceControlClass} disabled={pending} onClick={onRefresh}>Refresh roster</button> :
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={onClose}>Cancel</button>}
        {!needsRefresh && <button type="button" className={workspacePrimaryClass} disabled={!canSend} onClick={() => void submit()}>
          {pending ? "Please wait" : attempt ? "Check publication again" : "Publish selected reports"}
        </button>}
      </div>
    </div>
  </WorkspaceDialog>;
}
