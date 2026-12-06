"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { admissionsPath, waitlistStatuses } from "./navigation";

const capacity = api.functions.admissionsCapacity;
type Entry = FunctionReturnType<typeof capacity.listWaitlistEntries>["page"][number];

export function OfferReview({ entry, schoolId, context, returnTo, canReview, onClose, onReserved }: {
  entry: Entry;
  schoolId: Id<"schools">;
  context: string;
  returnTo: string;
  canReview: boolean;
  onClose: () => void;
  onReserved: () => void;
}) {
  const [reviewId, setReviewId] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const attempt = useRef<{ reason: string; key: string } | null>(null);
  const queries = useMemo((): RequestForQueries => {
    if (!canReview) return {};
    return { preview: { query: capacity.previewWaitlistOfferPromotion, args: { schoolId, waitlistEntryId: entry.id, reviewRequestId: reviewId } } };
  }, [canReview, entry.id, reviewId, schoolId]);
  const results: { preview?: FunctionReturnType<typeof capacity.previewWaitlistOfferPromotion> | Error } = useQueries(queries);
  const preview = results.preview instanceof Error ? null : results.preview;
  const promote = useMutation(capacity.promoteWaitlistOffer);
  const canConfirm = preview?.status === "waiting" && preview.isActiveSession &&
    (!preview.overrideRequired || (preview.canOverride && reason.trim().length > 0));
  const occupancy = (used: number, limit: number | null) => limit === null ? String(used) : `${used} / ${limit}`;
  const application = entry.linkedApplication;

  async function confirm() {
    if (!preview || !canConfirm || busy) return;
    const overrideReason = preview.overrideRequired ? reason.trim() : "";
    if (attempt.current?.reason !== overrideReason) attempt.current = { reason: overrideReason, key: crypto.randomUUID() };
    setBusy(true);
    setFailure("");
    try {
      await promote({ schoolId, waitlistEntryId: entry.id, idempotencyKey: attempt.current.key, ...(overrideReason ? { overrideReason } : {}) });
      onReserved();
      appToast.success("Seat reserved");
    } catch (error) {
      setFailure(error instanceof ConvexError
        ? "The seat was not reserved. Check the updated seat availability before trying again."
        : "We couldn’t confirm the reservation. Check the waitlist before trying again.");
      setReviewId(crypto.randomUUID());
    } finally {
      setBusy(false);
    }
  }

  return <WorkspaceDialog title={canReview ? "Review seat offer" : "Waitlist entry"} description={canReview ? "No seat is reserved until you confirm." : waitlistStatuses[entry.status]} placement="right" wide onClose={onClose} closeDisabled={busy}>
    <div className="space-y-3">
      <WorkspaceDetail title={entry.applicantName} description={context} rows={preview ? [
        ["Occupied now", occupancy(preview.activeEnrolled + preview.reservedSeats, preview.seatLimit)],
        ["After this offer", occupancy(preview.occupiedAfter, preview.seatLimit)],
        ["Seats reserved by this offer", preview.status === "waiting" ? 1 : 0],
      ] : undefined}>
        {application?.hasSubmission && !busy && <Link prefetch={false} className={`${workspaceControlClass} mt-2`} href={`${admissionsPath}/${encodeURIComponent(application.publicId)}?${new URLSearchParams({ returnTo })}`}>Open linked application</Link>}
      </WorkspaceDetail>
      {canReview && <>
        {preview === undefined && <p role="status" className="text-sm text-ui-fg-muted">Checking current seat availability…</p>}
        {preview === null && <div role="alert" className="space-y-2 text-sm text-status-error-fg">
          <p>Couldn’t check seat availability.</p>
          <button type="button" className={workspaceControlClass} onClick={() => setReviewId(crypto.randomUUID())}>Check again</button>
        </div>}
        {preview && <>
          {preview.status !== "waiting" || !preview.isActiveSession ? <p role="status" className="text-sm text-ui-fg-muted">This entry is no longer waiting in the active session.</p> : <>
            <div className="rounded-lg border border-dashed border-status-warning-fg bg-status-warning-bg p-3 text-xs text-status-warning-fg">
              <p className="font-extrabold">{preview.overrideRequired ? "This class is full" : "This offer reserves a seat"}</p>
              <p className="mt-1">{preview.overrideRequired && !preview.canOverride ? "Only staff with permission can approve an extra seat." : "This does not enroll the applicant, change the application, or send a message."}</p>
            </div>
            {preview.overrideRequired && preview.canOverride && <label className="grid gap-1 text-sm font-bold">
              Reason for the extra seat
              <textarea className={`${workspaceInputClass} py-2`} rows={3} maxLength={500} required disabled={busy} value={reason} onChange={event => setReason(event.target.value)} />
            </label>}
          </>}
        </>}
        {failure && <p role="alert" className="text-sm text-status-error-fg">{failure}</p>}
      </>}
      <div className="flex flex-wrap gap-2">
        {canReview && <button type="button" className={workspacePrimaryClass} disabled={!canConfirm || busy} onClick={() => void confirm()}>
          {busy ? "Reserving seat…" : preview?.overrideRequired && preview.canOverride ? "Confirm extra seat" : "Confirm seat offer"}
        </button>}
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>{canReview ? "Cancel" : "Back to waitlist"}</button>
      </div>
    </div>
  </WorkspaceDialog>;
}
