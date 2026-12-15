import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatMoney } from "../utils";

const billing = api.functions.billing;
type CancelRequest = FunctionArgs<typeof billing.cancelSingleInvoice>;

export function SingleInvoiceCancellation({ schoolId, invoiceId, student, onClose }:
  Pick<CancelRequest, "schoolId" | "invoiceId"> & { student: string; onClose: () => void }) {
  const preview = useQuery(billing.previewCancelSingleInvoice, { schoolId, invoiceId });
  const cancel = useMutation(billing.cancelSingleInvoice);
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState<CancelRequest>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState(false);

  async function confirm() {
    if (busy) return;
    if (!submitted && (!preview || preview.blockedReason || !reason.trim())) return;
    const request = submitted ?? (preview && {
      schoolId, invoiceId, reason: reason.trim(), reviewedVersion: preview.reviewedVersion, idempotencyKey: crypto.randomUUID(),
    });
    if (!request) return;
    setSubmitted(request);
    setBusy(true);
    setError("");
    try {
      setCancelled((await cancel(request)).cancelled);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "Cancellation wasn’t confirmed. Try checking it again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog title={cancelled ? "Bill cancelled" : "Cancel bill"} placement="right" wide onClose={onClose} closeDisabled={busy}>
    {cancelled ? <div className="grid gap-3">
      <p role="status">The bill is cancelled and stays in the student’s history.</p>
      <button type="button" className={workspacePrimaryClass} onClick={onClose}>Done</button>
    </div> : <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void confirm(); }}>
      {preview ? <WorkspaceDetail title={preview.billName} description={student} rows={[
        ["Invoice", preview.invoiceNumber], ["Balance due", formatMoney(preview.balanceDue, preview.currency)],
        ...(preview.sourceReference ? [["School record reference", preview.sourceReference] as [string, string]] : []),
      ]} /> : <p role="status">Checking the bill and its payments…</p>}
      {preview?.blockedReason && <p role="status" className="text-sm text-ui-fg-muted">{preview.blockedReason}</p>}
      {preview && !preview.blockedReason && <>
        <p className="text-sm text-ui-fg-muted">Cancelled bills stay in history and cannot be paid.
          {preview.sourceReference && " You can reuse the school record reference on a corrected bill."}</p>
        <label className="grid gap-1 text-sm font-semibold">Reason for cancelling
          <textarea required maxLength={500} placeholder="For example, entered by mistake" value={reason}
            className={`${workspaceInputClass} min-h-20 py-2`} disabled={Boolean(submitted)} onChange={event => setReason(event.target.value)} />
        </label>
      </>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {(submitted || (preview && !preview.blockedReason)) && <button type="submit" className={workspacePrimaryClass} disabled={busy || !reason.trim()}>
          {busy ? "Cancelling…" : submitted ? "Check cancellation" : "Confirm cancellation"}
        </button>}
        {submitted && error ? <button type="button" className={workspaceControlClass} onClick={() => {
          setSubmitted(undefined); setError("");
        }}>Review again</button> : <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>Back to invoice</button>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
