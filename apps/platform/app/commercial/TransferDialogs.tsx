"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { commercialError, formatNaira } from "./display";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const split = api.functions.academic.splitBilling;

const label = "grid gap-1 text-sm font-bold";
const errorClass = "break-words rounded-lg border border-dotted border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg";

export function RecordTransferDialog({ schoolId, schoolName, fromTest, onClose }: {
  schoolId: Id<"schools">;
  schoolName: string;
  fromTest: boolean;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [entry, setEntry] = useState<{ amountKobo: number; reference: string; notes?: string }>();
  const [confirmed, setConfirmed] = useState<{ key: string; text: string }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const reviewForm = useRef<HTMLFormElement>(null);
  useEffect(() => { if (entry) reviewForm.current?.focus(); }, [entry]);
  const preview = useQuery(split.previewManualSchoolSaasPayment, entry ? { ...entry, schoolId, providerMode: "live" } : "skip");
  const record = useMutation(split.recordManualSchoolSaasPayment);
  const reviewed = entry && preview?.schoolId === schoolId && preview.providerMode === "live" && preview.amountKobo === entry.amountKobo;
  const billingPeriodKey = reviewed ? preview.billingPeriodKey : null;
  const reviewKey = billingPeriodKey && preview && !preview.conflict
    ? JSON.stringify([preview.schoolId, preview.schoolName, preview.providerMode, billingPeriodKey, preview.periodLabel, preview.amountKobo, preview.currentOwedKobo, preview.afterOwedKobo, preview.overpaymentCreditKobo, preview.balanceUnavailable, preview.isReplay])
    : null;
  // Discard the text on any change; a returning preview must not restore it.
  if (confirmed && confirmed.key !== reviewKey) setConfirmed(undefined);
  const confirmation = confirmed?.key === reviewKey ? confirmed.text : "";

  function review(event: React.FormEvent) {
    event.preventDefault();
    const amountKobo = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo < 100 || !reference.trim() || reference.trim().length > 120) {
      setError("Enter the amount received (at least ₦1.00) and the bank transfer reference.");
      return;
    }
    setError("");
    setConfirmed(undefined);
    setEntry({ amountKobo, reference: reference.trim(), notes: notes.trim() || undefined });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!entry || !preview || !billingPeriodKey || !reviewKey || confirmation !== "CONFIRM" || pending) return;
    setPending(true);
    setError("");
    try {
      await record({ ...entry, schoolId, providerMode: "live", billingPeriodKey, confirmation });
      appToast.success(preview.isReplay ? "Transfer already recorded" : "Bank transfer recorded");
      onClose();
    } catch (error) {
      setError(commercialError(error, "Could not confirm the transfer was recorded. Review the details before retrying."));
    } finally {
      setPending(false);
    }
  }

  return <WorkspaceDialog title={entry ? "Review Live transfer" : "Record a bank transfer received"} description={<><PlatformRedactable id={`${schoolId}:record-transfer`} kind="name" value={schoolName} /> · Live · NGN</>} onClose={onClose} closeDisabled={pending}>
    {!entry ? <form onSubmit={review} className="space-y-4">
      <p className="text-sm text-ui-fg-muted">Enter the amount and reference from Melo&apos;s bank statement. Only record a transfer Melo has received.</p>
      {fromTest && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">You opened this from a Test balance. This credit goes to the school&apos;s Live records.</p>}
      <label className={label}>Amount received (₦)<input className={workspaceInputClass} type="number" inputMode="decimal" min="1" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} required /></label>
      <label className={label}>Bank transfer reference<input className={workspaceInputClass} value={reference} maxLength={120} onChange={event => setReference(event.target.value)} required /></label>
      <label className={label}>Note (optional)<input className={workspaceInputClass} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      {error && <p role="alert" className={errorClass}>{error}</p>}
      <button className={`${workspacePrimaryClass} w-full sm:w-auto`} type="submit">Review Live transfer</button>
    </form> : <form ref={reviewForm} tabIndex={-1} aria-label="Review Live transfer details" onSubmit={submit} className="space-y-4">
      {!preview ? <p role="status" className="text-sm text-ui-fg-muted">Checking the Live period and balance…</p> : !reviewed ? <p role="alert" className={errorClass}>This preview does not match the transfer. Go back and review the entry again.</p> : !billingPeriodKey ? <p role="alert" className={errorClass}>This school has no active billing period for Live payments. You can’t record this credit until there is a period to review.</p> : <>
        <WorkspaceDetail title="Credit to record" rows={[
          ["School", <PlatformRedactable key="school" id={`${schoolId}:transfer-review`} kind="name" value={preview.schoolName} />], ["Apply credit to", preview.periodLabel], ["Payment records", "Live · NGN"],
          ["Verified amount received", formatNaira(entry.amountKobo)], ["Bank transfer reference", entry.reference],
          ["Balance before", formatNaira(preview.currentOwedKobo)], ["Balance after", formatNaira(preview.afterOwedKobo)],
          ...((preview.overpaymentCreditKobo ?? 0) > 0 ? [["Overpayment credit", formatNaira(preview.overpaymentCreditKobo)] as [string, string]] : []),
        ]} />
        {preview.conflict ? <p role="alert" className={errorClass}>{preview.conflict}</p> : <>
          {preview.isReplay && <p className="text-sm text-ui-fg-muted">This transfer is already recorded. Confirming will not add another credit.</p>}
          {preview.balanceUnavailable && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">You can record the verified transfer. The balance for this period is unavailable before and after the credit.</p>}
          <p className="text-sm text-ui-fg-muted">This records a credit, not a payment or a school payout. It does not pay a contract invoice.</p>
          <label className={label}>
            Type CONFIRM to record<input className={workspaceInputClass} value={confirmation} onChange={event => { if (reviewKey) setConfirmed({ key: reviewKey, text: event.target.value }); }} autoComplete="off" required disabled={pending} />
          </label>
        </>}
      </>}
      {error && <p role="alert" className={errorClass}>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} disabled={pending} onClick={() => { setEntry(undefined); setError(""); }}>Edit transfer</button>
        <button type="submit" className={workspacePrimaryClass} disabled={!reviewKey || confirmation !== "CONFIRM" || pending}>{pending ? "Recording…" : "Record transfer credit"}</button>
      </div>
    </form>}
  </WorkspaceDialog>;
}

export function ReverseTransferDialog({ schoolId, schoolName, periodLabel, payment, onClose }: {
  schoolId: Id<"schools">;
  schoolName: string;
  periodLabel: string;
  payment: { _id: Id<"platformSchoolPayments">; reference: string; amountKobo: number };
  onClose: () => void;
}) {
  const reverse = useMutation(split.reverseManualSchoolSaasPayment);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || confirmation !== "CONFIRM" || !reason.trim()) return;
    setPending(true);
    setError("");
    try {
      await reverse({ schoolId, paymentId: payment._id, reason: reason.trim(), idempotencyKey: `reverse:${payment._id}:${payment.reference}`, confirmation });
      appToast.success("Transfer credit reversed");
      onClose();
    } catch (error) {
      setError(commercialError(error, "Could not confirm the reversal. Check the transfer history before retrying."));
    } finally {
      setPending(false);
    }
  }

  return <WorkspaceDialog title="Undo recorded credit" description={<><PlatformRedactable id={`${schoolId}:reverse-transfer`} kind="name" value={schoolName} /> · Live · {periodLabel}</>} onClose={onClose} closeDisabled={pending}>
    <form onSubmit={submit} className="space-y-4">
      <WorkspaceDetail title="Original transfer" rows={[["Reference", payment.reference], ["Credit to reverse", formatNaira(payment.amountKobo)], ["Payment records", "Live · NGN"]]} />
      <p className="text-sm text-ui-fg-muted">The original transfer stays in history. This does not send a bank refund.</p>
      <label className={label}>Reason for reversal<input className={workspaceInputClass} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} required /></label>
      <label className={label}>Type CONFIRM to reverse<input className={workspaceInputClass} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" required /></label>
      {error && <p role="alert" className={errorClass}>{error}</p>}
      <button className={workspacePrimaryClass} type="submit" disabled={pending || !reason.trim() || confirmation !== "CONFIRM"}>{pending ? "Reversing…" : "Reverse transfer credit"}</button>
    </form>
  </WorkspaceDialog>;
}
