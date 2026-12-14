"use client";

import { useId, useState, type FormEvent } from "react";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { billingDate } from "./BillingRecordDetails";

const previewQuery = api.functions.billingOutstandingFees.previewOldestFirstCheckout;
type Review = FunctionReturnType<typeof previewQuery>;

export function OutstandingFeeReview({ schoolId, invoiceId, studentName, period, currency }: {
  schoolId: Id<"schools">;
  invoiceId: Id<"studentInvoices">;
  studentName: string;
  period: string;
  currency: string;
}) {
  const id = useId();
  const convex = useConvex();
  const [amount, setAmount] = useState("");
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const prior = review;
    setError("");
    setReview(undefined);
    setChanged(false);
    const raw = amount.trim();
    const [whole, fraction = ""] = raw.split(".");
    const amountMinor = Number(`${whole}${fraction.padEnd(2, "0")}`);
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      setError("Enter an amount above zero with no more than two decimal places.");
      return;
    }
    setBusy(true);
    try {
      const next = await convex.query(previewQuery, { schoolId, invoiceId, amountMinor });
      setReview(next);
      setChanged(!!prior && (prior.reviewedVersion !== next.reviewedVersion || prior.checkout?.grossMinor !== next.checkout?.grossMinor));
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "Couldn’t load the current fees. Try again."));
    } finally { setBusy(false); }
  }

  const money = (minor: number) => formatBillingMinor(minor, review?.currency ?? currency);
  return <div className="space-y-4">
    <WorkspaceDetail title="Payment scope" rows={[["Student", studentName], ["Through", period], ["Currency", currency]]}>
      <form className="space-y-2" onSubmit={event => void preview(event)}>
        <label htmlFor={id} className="block text-sm font-semibold">Amount to review ({currency})</label>
        <input id={id} className={workspaceInputClass} inputMode="decimal" maxLength={18} value={amount} disabled={busy}
          aria-describedby={`${id}-help`} onChange={event => { setAmount(event.target.value); setReview(undefined); setError(""); setChanged(false); }} />
        <p id={`${id}-help`} className="text-xs text-ui-fg-muted">This preview shows how much would go to bills and any checkout fees separately. No payment is started.</p>
        <button type="submit" className={workspacePrimaryClass} disabled={busy}>{busy ? "Checking fees…" : review ? "Review current fees" : "Review fee allocation"}</button>
      </form>
    </WorkspaceDetail>
    {error && <p role="alert" className="text-sm text-ui-fg">{error}</p>}
    {review && <>
      {changed && <p role="status" className="text-sm font-semibold">The review changed. Check the updated amounts below.</p>}
      {review.checkout && <WorkspaceDetail title="Oldest billing period first"
        description={review.totalAfterMinor > 0 ? "This payment starts with the oldest unpaid bills. Any remaining balance can be paid in a separate checkout later." : "This payment covers all unpaid bills in this review."}
        rows={[[(review.checkout.coveredPeriods?.length ?? 0) > 1 ? "Periods" : "Period", review.checkout.periodLabel ?? (review.checkout.annually ? review.checkout.sessionName : `${review.checkout.termName} · ${review.checkout.sessionName}`)],
          ["To school fees", money(review.amountMinor)], ["Checkout fees", money(review.checkout.feeMinor)],
          ["Estimated checkout total", money(review.checkout.grossMinor)]]} />}
      <WorkspaceDetail title="Fees in payment order" description="Only this student’s bills at this school are included. Earlier terms come first.">
        <ol className="space-y-2">
          {review.rows.map(row => <li key={row.invoiceId} className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">
            <p className="font-bold">{row.manuallyRecorded ? "Manually recorded fees" : row.group === "current" ? "School fees" : "Prior-term invoice"} · {row.invoiceNumber}</p>
            <p className="text-xs text-ui-fg-muted">{row.termName} · {row.sessionName} · Due {billingDate(row.dueDate, true)}</p>
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div><dt className="text-ui-fg-muted">Before</dt><dd className="break-words font-semibold">{money(row.beforeMinor)}</dd></div>
              <div><dt className="text-ui-fg-muted">Payment</dt><dd className="break-words font-semibold">{money(row.appliedMinor)}</dd></div>
              <div><dt className="text-ui-fg-muted">After</dt><dd className="break-words font-semibold">{money(row.afterMinor)}</dd></div>
            </dl>
          </li>)}
        </ol>
      </WorkspaceDetail>
      <WorkspaceDetail title="Totals in this review" rows={[
        ["Reviewed balance before payment", money(review.totalBeforeMinor)],
        ["Amount to apply to fees", money(review.amountMinor)],
        ["Balance after payment", money(review.totalAfterMinor)],
      ]} />
    </>}
  </div>;
}
