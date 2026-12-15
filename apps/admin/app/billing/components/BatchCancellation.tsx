import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

export function BatchCancellation({ schoolId, applicationId, onClose }: {
  schoolId: Id<"schools">; applicationId: Id<"feePlanApplications">; onClose: () => void;
}) {
  const [sendNotices, setSendNotices] = useState(false);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ version: string; key: string }>();
  const [result, setResult] = useState<{ cancelledCount: number; noticeCount: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const preview = useQuery(api.functions.billing.previewCancelFeePlanBatch, { schoolId, feePlanApplicationId: applicationId, sendNotices });
  const cancel = useMutation(api.functions.billing.cancelFeePlanBatch);
  const changed = Boolean(review && preview && review.version !== preview.reviewedVersion);

  async function confirm() {
    if (!review || busy) return;
    setSubmitted(true);
    setBusy(true);
    setError("");
    try {
      setResult(await cancel({ schoolId, feePlanApplicationId: applicationId, sendNotices, reason,
        reviewedVersion: review.version, idempotencyKey: review.key }));
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "Cancellation wasn't confirmed. Check this request before trying again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog title={result ? "Batch cancellation recorded" : "Cancel bills from this batch"}
    placement="right" wide onClose={onClose} closeDisabled={busy}>
    {result ? <div className="grid gap-3">
      <p role="status">{result.cancelledCount} {result.cancelledCount === 1 ? "bill cancelled" : "bills cancelled"}. {result.noticeCount} family emails queued.</p>
      <button type="button" className={workspacePrimaryClass} onClick={onClose}>Done</button>
    </div> : <div className="grid gap-3">
      {preview ? <WorkspaceDetail title={preview.planName}
        description={`${preview.schoolName} · ${preview.className} · ${preview.termName} · Issued ${new Date(preview.issuedAt).toLocaleDateString("en-NG")}`}
        rows={[["Unpaid or draft bills to cancel", preview.counts.cancellable], ["Bills with payments kept", preview.counts.paid],
          ["Payments still being checked", preview.counts.in_flight], ["Already cancelled", preview.counts.already_cancelled],
          ...(preview.counts.unchanged ? [["Other bills kept", preview.counts.unchanged] as [string, number]] : []),
          ["Family emails to queue", preview.noticeCount]]}>
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">Review individual bills</summary>
          <ul className="divide-y divide-ui-border">
            {preview.bills.map(bill => <li key={bill.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{bill.reference}</span><span className="text-ui-fg-muted">{{ cancellable: "Will be cancelled", paid: "Payment on record",
                in_flight: "Payment still being checked", already_cancelled: "Already cancelled", unchanged: "Kept unchanged" }[bill.state]}</span>
            </li>)}
          </ul>
        </details>
      </WorkspaceDetail> : <p role="status">Checking bills and payments…</p>}
      <p className="text-sm text-ui-fg-muted">Cancelled bills stay in history and cannot be paid. Other batches, posted payments and future billing stay unchanged.</p>
      {preview?.noticesAvailable ? <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sendNotices} disabled={Boolean(review)} onChange={event => setSendNotices(event.target.checked)} />
        Queue cancellation emails for eligible families
      </label> : preview && <p className="text-sm text-ui-fg-muted">Cancellation emails aren&apos;t available for this review.</p>}
      <label className="grid gap-1 text-xs font-extrabold">Reason for cancelling this batch
        <textarea className={`${workspaceInputClass} min-h-20 py-2`} maxLength={500} value={reason}
          disabled={Boolean(review)} onChange={event => setReason(event.target.value)} />
      </label>
      {changed && <p role="status" className="text-sm text-ui-fg-muted">The bills or payments changed. Review the new counts before confirming.</p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {review ? <>
          <button type="button" className={workspacePrimaryClass} disabled={busy || (!submitted && changed)} onClick={() => void confirm()}>
            {busy ? "Checking…" : submitted ? "Check cancellation" : "Confirm cancellation"}
          </button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => {
            setSubmitted(false); setReview(undefined); setError("");
          }}>Back to review</button>
        </> : <button type="button" className={workspaceControlClass} disabled={!preview?.counts.cancellable || !reason.trim()}
          onClick={() => preview && setReview({ version: preview.reviewedVersion, key: crypto.randomUUID() })}>Review cancellation</button>}
      </div>
    </div>}
  </WorkspaceDialog>;
}
