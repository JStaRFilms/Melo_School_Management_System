"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";

const recovery = api.functions.billingReconciliation;

export function OutstandingPaymentRecovery({ schoolId }: { schoolId: Id<"schools"> }) {
  const convex = useConvex();
  const apply = useMutation(recovery.matchUnmatchedTransfer);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<{ data: NonNullable<FunctionReturnType<typeof recovery.lookupOldestFirstRecovery>>; key: string }>();
  const data = result?.data;
  if (saved) return <p role="status">Payment applied. View the itemized receipt in Payments.</p>;

  return <div className="space-y-4">
    <form className="grid gap-2" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setResult(undefined);
      setError("");
      setBusy(true);
      try {
        const found = await convex.query(recovery.lookupOldestFirstRecovery, { schoolId, reference });
        if (found) setResult({ data: found, key: crypto.randomUUID() });
        else setError("No verified, unapplied payment was found for this reference.");
      } catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t check this reference.")); }
      finally { setBusy(false); }
    }}>
      <label className="space-y-1 text-sm font-semibold">Original payment reference
        <input required className={workspaceInputClass} maxLength={200} value={reference} disabled={busy}
          onChange={event => { setReference(event.target.value); setResult(undefined); setReason(""); setError(""); }} />
      </label>
      <button type="submit" className={`${workspacePrimaryClass} justify-self-start`} disabled={busy}>{data ? "Review current fees" : "Check reference"}</button>
    </form>
    {data && <>
      <WorkspaceDetail title="Payment received, not yet applied" rows={[["Reference", data.reference], ["Verified amount received", formatBillingMinor(data.receivedMinor, data.currency)]]}>
        <p className="text-sm text-ui-fg-muted">Don’t ask the family to pay again. Verification does not confirm bank payout.</p>
      </WorkspaceDetail>
      {data.conflict && <p role="status" className="text-sm">{data.conflict}</p>}
      {data.oldestFirst && <WorkspaceDetail title="Review allocation" rows={data.oldestFirst.rows.map(row => [row.invoiceNumber,
        `${formatBillingMinor(row.appliedMinor, data.currency)} applied · ${formatBillingMinor(row.afterMinor, data.currency)} remaining`])} />}
      {data.canApply && data.oldestFirst && result ? <form className="grid gap-2" onSubmit={async event => {
        event.preventDefault();
        if (busy || !data.oldestFirst || !reason.trim()) return;
        setBusy(true);
        setError("");
        try {
          await apply({ schoolId, transferId: data.transferId, invoiceId: data.invoiceId, idempotencyKey: result.key,
            reason: reason.trim(), reviewedVersion: data.oldestFirst.reviewedVersion });
          setSaved(true);
        } catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t confirm the allocation. Check the original reference again.")); }
        finally { setBusy(false); }
      }}>
        <label className="space-y-1 text-sm font-semibold">Reason for applying
          <input required className={workspaceInputClass} value={reason} maxLength={200} disabled={busy} onChange={event => setReason(event.target.value)} />
        </label>
        <button type="submit" className={`${workspacePrimaryClass} justify-self-start`} disabled={busy}>Apply this payment</button>
      </form> : !data.conflict && <p className="text-sm">Applying reviewed payments is not available yet.</p>}
    </>}
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
