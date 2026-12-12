import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import type { InvoiceRow } from "./BillingRecordDetails";

const approvals = api.functions.billingApprovals;
type PreviewRow = FunctionReturnType<typeof approvals.previewWaiver>["rows"][number];

export function WaiverRequest({ schoolId, row, onClose }: {
  schoolId: Id<"schools">; row: InvoiceRow; onClose: () => void;
}) {
  const client = useConvex();
  const request = useMutation(approvals.requestReliefApproval);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ preview: PreviewRow; key: string }>();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const { _id, invoiceNumber, currency } = row.invoice;
  const money = (minor: number) => formatBillingMinor(minor, currency);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || sent) return;
    const amountMinor = parseBillingMinor(amount);
    if (amountMinor === null || !reason.trim()) {
      setError("Enter a positive amount with up to two decimal places and give a reason.");
      return;
    }
    running.current = true;
    setPending(true);
    setError("");
    try {
      if (review) {
        if (review.preview.conflict) return;
        await request({ schoolId, relief: { kind: "waiver", reviewedVersion: review.preview.version,
          target: { invoiceId: review.preview.invoiceId, amountMinor: review.preview.amountMinor } },
        reason: reason.trim(), idempotencyKey: review.key });
        setSent(true);
      } else {
        const result = await client.query(approvals.previewWaiver, {
          schoolId, target: { invoiceId: _id as Id<"studentInvoices">, amountMinor },
        });
        if (!result.rows[0]) { setError("The invoice could not be reviewed."); return; }
        setReview({ preview: result.rows[0], key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, review ? "The request wasn't confirmed. Try again from this review." : "The waiver preview is unavailable."));
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return <WorkspaceDialog title="Reduce invoice" description={`${invoiceNumber} · ${row.studentName}`} placement="right" wide closeDisabled={pending} onClose={onClose}>
    {sent ? <div className="grid gap-3">
      <p role="status" className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">Waiver requested. The invoice balance changes only if another staff member approves it.</p>
      <button type="button" className={workspaceControlClass} onClick={onClose}>Back to invoice</button>
    </div> : <form onSubmit={submit} className="grid gap-3">
      <WorkspaceDetail title="Waiver" description="Forgive part or all of the unpaid fees. This is not a payment." rows={review ? [
        ["Amount due at review", money(review.preview.beforeMinor)], ["Waiver amount", money(review.preview.amountMinor)],
        ...(!review.preview.conflict ? [["Amount due if approved", money(review.preview.afterMinor)] as [string, string]] : []),
        ["Reason", <span key="reason" className="break-words">{reason.trim()}</span>],
      ] : undefined} />
      {review?.preview.conflict && <p role="alert" className="text-sm text-status-error-fg">{review.preview.conflict}</p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {!review && <fieldset className="grid min-w-0 gap-3" disabled={pending}>
        <label className="grid gap-1 text-xs font-extrabold">Waiver amount ({currency})
          <input className={workspaceInputClass} inputMode="decimal" required value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        <label className="grid gap-1 text-xs font-extrabold">Reason for waiver
          <textarea className={`${workspaceInputClass} min-h-20 py-2`} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
      </fieldset>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || Boolean(review?.preview.conflict)} className={workspacePrimaryClass}>
          {pending ? (review ? "Sending request…" : "Checking balance…") : review ? "Request approval" : "Review waiver"}
        </button>
        {review && <button type="button" disabled={pending} className={workspaceControlClass} onClick={() => { setReview(undefined); setError(""); }}>Edit waiver</button>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
