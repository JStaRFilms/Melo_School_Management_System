import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, formatMoney } from "../utils";

export function ReverseManualPaymentDialog({ schoolId, paymentId, onClose }: {
  schoolId: Id<"schools">; paymentId: Id<"billingPayments">; onClose: () => void;
}) {
  const [asOf] = useState(Date.now);
  const preview = useQuery(api.functions.billing.previewManualPaymentReversal, { schoolId, paymentId, asOf });
  const reverse = useMutation(api.functions.billing.reverseManualPayment);
  const [reason, setReason] = useState("");
  const [confirmedVersion, setConfirmedVersion] = useState<string>();
  const [pending, setPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const request = useRef<{ key: string; reason: string; version: string } | undefined>(undefined);
  const review = preview?.blockedReason === null ? preview : undefined;
  const validReason = reason.trim().length >= 8 && reason.trim().length <= 240;
  const confirmed = review !== undefined && confirmedVersion === review.reviewedVersion;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || !validReason || !confirmed || submitting.current || completed) return;
    const trimmed = reason.trim();
    if (request.current?.reason !== trimmed || request.current.version !== review.reviewedVersion) {
      request.current = { key: crypto.randomUUID(), reason: trimmed, version: review.reviewedVersion };
    }
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      await reverse({ schoolId, paymentId, reason: trimmed, idempotencyKey: request.current.key, expectedInvoiceVersion: review.reviewedVersion });
      setCompleted(true);
    } catch (error) {
      setError(getUserFacingErrorMessage(error, "The reversal wasn't confirmed. Check the payment details before trying again."));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <WorkspaceDialog title="Reverse manual payment" description="This restores the invoice balance. It does not send money back." onClose={onClose} closeDisabled={pending}>
    {completed ? <div className="grid justify-items-start gap-3">
      <p role="status" className="text-sm">Payment reversed. The original payment remains on record.</p>
      <button type="button" className={workspaceControlClass} onClick={onClose}>Back to payment</button>
    </div> : <form onSubmit={submit} className="grid gap-3">
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {preview === undefined && <p role="status" className="text-sm text-ui-fg-muted">Checking this payment…</p>}
      {preview?.blockedReason && <p role="status" className="text-sm text-ui-fg-muted">{preview.blockedReason}</p>}
      {review && <>
        <WorkspaceDetail title="Payment and invoice" rows={[
          ["Payment reference", review.paymentReference], ["Amount to reverse", formatBillingMinor(review.amountMinor, review.currency)],
          ["Invoice", review.invoiceNumber], ["Balance before reversal", formatMoney(review.current.balanceDue, review.currency)],
          ["Balance after reversal", formatMoney(review.projected.balanceDue, review.currency)],
        ]} />
        <fieldset disabled={pending} className="grid min-w-0 gap-3">
          <label className="grid gap-1 text-sm font-bold">Reason for reversal
            <textarea required minLength={8} maxLength={240} className={`${workspaceInputClass} min-h-20 py-2`} value={reason}
              placeholder="Applied to Second Term bill instead of past-due arrears" onChange={event => setReason(event.target.value)} />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" required className="mt-1 accent-ui-accent" checked={confirmed}
              onChange={event => setConfirmedVersion(event.target.checked ? review.reviewedVersion : undefined)} />
            I understand this keeps the original payment in the audit log and restores the unpaid balance on this invoice.
          </label>
        </fieldset>
      </>}
      <div className="flex flex-wrap gap-2">
        {review && <button type="submit" disabled={pending || !validReason || !confirmed} className={workspacePrimaryClass}>
          {pending ? "Reversing…" : "Reverse payment"}
        </button>}
        <button type="button" disabled={pending} onClick={onClose} className={workspaceControlClass}>Cancel</button>
      </div>
    </form>}
  </WorkspaceDialog>;
}
