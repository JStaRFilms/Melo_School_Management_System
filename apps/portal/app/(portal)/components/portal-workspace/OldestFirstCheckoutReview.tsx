"use client";

import { useId, useState } from "react";
import { useConvex, useConvexConnectionState } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { formatMoneyMajor } from "@school/shared/format";
import { WorkspaceDialog, WorkspaceDetail, workspaceInputClass, workspacePrimaryClass } from "@school/ui";


const previewQuery = api.functions.billingOutstandingFees.previewOwnOldestFirstCheckout;

export function OldestFirstCheckoutReview({ invoiceId, currency, busy, onClose, onPay }: {
  invoiceId: Id<"studentInvoices">; currency: string; busy: boolean;
  onClose: () => void;
  onPay: (options: Required<Pick<FunctionArgs<typeof api.functions.billing.initializePortalOnlinePayment>, "oldestFirst">>) => Promise<void>;
}) {
  const id = useId();
  const convex = useConvex();
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState();
  const [amount, setAmount] = useState("");
  const [result, setResult] = useState<{ review: FunctionReturnType<typeof previewQuery>; enteredMinor: number; connection: number }>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const fresh = isWebSocketConnected && result?.connection === connectionCount ? result : undefined;
  const reviewing = busy || checking;
  const money = (minor: number) => formatMoneyMajor(minor / 100, currency);

  return <WorkspaceDialog title="Review how your payment will be applied" onClose={onClose} closeDisabled={reviewing} wide>
    <div className="space-y-4">
      <form className="space-y-2" onSubmit={async event => {
        event.preventDefault();
        if (reviewing || !isWebSocketConnected) return;
        setResult(undefined);
        setError("");
        const raw = amount.trim();
        const [whole, fraction = ""] = raw.split(".");
        const enteredMinor = Number(`${whole}${fraction.padEnd(2, "0")}`);
        if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(enteredMinor) || enteredMinor <= 0) {
          setError("Enter an amount above zero with no more than two decimal places.");
          return;
        }
        setChecking(true);
        try {
          const review = await convex.query(previewQuery, { invoiceId, amountMinor: enteredMinor });
          setResult({ review, enteredMinor, connection: connectionCount });
        } catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t load the current fees. Try again.")); }
        finally { setChecking(false); }
      }}>
        <label htmlFor={id} className="block text-sm font-semibold">Amount to review ({currency})</label>
        <input id={id} inputMode="decimal" className={workspaceInputClass} maxLength={18} value={amount} disabled={reviewing}
          onChange={event => { setAmount(event.target.value); setResult(undefined); setError(""); }} />
        <button type="submit" className={workspacePrimaryClass} disabled={reviewing || !isWebSocketConnected}>
          {checking ? "Checking fees…" : fresh ? "Review current fees" : "Review fee allocation"}
        </button>
      </form>
      {!isWebSocketConnected && <p role="status" className="text-sm">Reconnect to review the latest fees.</p>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {fresh && <>
        <WorkspaceDetail title="Oldest billing period first" rows={[["Period", fresh.review.periodLabel],
          ["To school fees", money(fresh.review.amountMinor)], ["Checkout fees", money(fresh.review.feeMinor)],
          ["Estimated checkout total", money(fresh.review.grossMinor)], ["Balance left after this payment", money(fresh.review.totalAfterMinor)]]} />
        <WorkspaceDetail title="Fees in payment order">
          <ol className="divide-y divide-ui-border text-sm">
            {fresh.review.rows.map(row => <li key={row.invoiceId} className="space-y-1 py-2">
              <p className="font-semibold">{row.invoiceNumber} · {row.termName} · {row.sessionName}</p>
              <p>Before: {money(row.beforeMinor)} · To this bill: {money(row.appliedMinor)} · After: {money(row.afterMinor)}</p>
            </li>)}
          </ol>
        </WorkspaceDetail>
        <p className="text-sm text-ui-fg-muted">Bills left over need a new review and a separate confirmation.</p>
        {fresh.review.canStart ? <button className={workspacePrimaryClass} type="button" disabled={reviewing} onClick={() => {
          setResult(undefined);
          void onPay({ oldestFirst: { amountMinor: fresh.enteredMinor, confirmation: fresh.review.confirmation } });
        }}>{busy ? "Opening checkout…" : "Confirm and continue to Paystack"}</button> : <p className="text-sm">Checkout from this review is not available yet.</p>}
      </>}
    </div>
  </WorkspaceDialog>;
}
