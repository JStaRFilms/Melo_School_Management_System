import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import { readSponsorAllocationAttempt, type SponsorAllocationAttempt } from "../sponsor-allocation-recovery";
import { supportsSingleInvoicePayment, type InvoiceRow } from "./BillingRecordDetails";

const credits = api.functions.billingCredits;
const money = (minor: number) => formatBillingMinor(minor, "NGN");
type Target = { invoiceId: Id<"studentInvoices">; amountMinor: number };

export function SponsorAllocation({ schoolId, creditId, storageKey, invoices, initialInvoiceId, remainingMinor, onCancel, onPosted, onBusy }: {
  schoolId: Id<"schools">; creditId: Id<"sponsorCredits">; storageKey: string; invoices: InvoiceRow[]; initialInvoiceId?: string;
  remainingMinor: number; onCancel: () => void; onPosted: () => void; onBusy: (busy: boolean) => void;
}) {
  const client = useConvex();
  const allocate = useMutation(credits.allocateSponsorCredit);
  const eligible = invoices.filter(row => row.invoice.currency === "NGN" && supportsSingleInvoicePayment(row));
  const [picked, setPicked] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const invoice = eligible.find(row => row.invoice._id === initialInvoiceId);
    return invoice ? { [invoice.invoice._id]: Math.min(invoice.invoice.balanceDue, remainingMinor / 100).toFixed(2) } : {};
  });
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ quote: FunctionReturnType<typeof credits.previewSponsorAllocation>; targets: Target[]; key: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState(() => readSponsorAllocationAttempt(storageKey));
  const running = useRef(false);
  const labels = new Map(invoices.map(row => [row.invoice._id, `${row.invoice.invoiceNumber} · ${row.studentName}`]));
  const conflict = review && (review.quote.conflict || review.quote.rows.some(row => row.conflict));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || conflict) return;
    if (pendingAttempt || review) {
      const attempt = pendingAttempt ?? (review && { targets: review.targets, reason: reason.trim(), idempotencyKey: review.key, reviewedVersion: review.quote.version });
      if (!attempt) return;
      await post(attempt);
      return;
    }
    const targets: Target[] = [];
    for (const [id, amount] of Object.entries(amounts)) {
      const amountMinor = parseBillingMinor(amount);
      if (amountMinor === null) { setError("Enter a positive amount with up to two decimal places for each invoice."); return; }
      targets.push({ invoiceId: id as Id<"studentInvoices">, amountMinor });
    }
    if (!targets.length || !reason.trim()) { setError("Choose at least one invoice and give a reason."); return; }
    running.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const quote = await client.query(credits.previewSponsorAllocation, { schoolId, sponsorCreditId: creditId, targets });
      setReview({ quote, key: crypto.randomUUID(), targets });
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The allocation couldn't be reviewed."));
    } finally { running.current = false; setBusy(false); onBusy(false); }
  }

  async function post(attempt: SponsorAllocationAttempt) {
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved && readSponsorAllocationAttempt(storageKey)?.idempotencyKey !== attempt.idempotencyKey) {
        setError("There is an earlier allocation to check. Reopen this deposit before posting another.");
        return;
      }
      if (!saved) window.sessionStorage.setItem(storageKey, JSON.stringify(attempt));
    } catch {
      setError("This browser couldn't keep the allocation for retry. Posting didn't start.");
      return;
    }
    running.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    let resolved = false;
    try {
      await allocate({ ...attempt, schoolId, sponsorCreditId: creditId,
        targets: attempt.targets.map(({ invoiceId, amountMinor }) => ({ invoiceId: invoiceId as Id<"studentInvoices">, amountMinor })) });
      window.sessionStorage.removeItem(storageKey);
      resolved = true;
      onPosted();
    } catch (cause) {
      if (cause instanceof ConvexError) {
        // A server rejection rolls back the write. A missing reply does not.
        try { window.sessionStorage.removeItem(storageKey); resolved = true; } catch { /* Keep replay locked if browser storage cannot be cleared. */ }
      }
      setError(resolved ? getUserFacingErrorMessage(cause, "The allocation couldn't be posted.")
        : "Posting wasn't confirmed. Check allocation history below, then retry this same allocation before making changes.");
    } finally { running.current = false; setBusy(false); setPendingAttempt(resolved ? null : attempt); onBusy(false); }
  }

  return <form className="grid gap-3" onSubmit={submit}>
    {pendingAttempt && !review ? <WorkspaceDetail title="Allocation to check"
      description="You started posting this allocation. Check the history below or retry exactly what you submitted."
      rows={[...pendingAttempt.targets.map<[string, string]>(target => [labels.get(target.invoiceId) ?? "Invoice", money(target.amountMinor)]), ["Reason", pendingAttempt.reason]]} />
      : review ? <WorkspaceDetail title="Review allocation" rows={[
      ["Available before allocation", money(review.quote.remainingMinor)],
      ...review.quote.rows.map<[string, string]>(row => [labels.get(row.invoiceId) ?? "Invoice", row.conflict ??
        `${money(row.amountMinor)} applied · ${money(row.beforeMinor - row.amountMinor)} still due`]),
      ...(!conflict ? [["Credit left after posting", money(review.quote.remainingMinor - review.quote.totalMinor)] as [string, string]] : []),
      ["Reason", reason.trim()],
    ]} /> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-extrabold">Invoice to add
          <select className={workspaceInputClass} value={picked} onChange={event => setPicked(event.target.value)}>
            <option value="">Choose an unpaid NGN invoice</option>
            {eligible.filter(row => !(row.invoice._id in amounts)).map(row => <option key={row.invoice._id} value={row.invoice._id}>{labels.get(row.invoice._id)}</option>)}
          </select>
        </label>
        <button type="button" className={`${workspaceControlClass} shrink-0`} disabled={!picked || Object.keys(amounts).length >= 50} onClick={() => {
          setAmounts(current => ({ ...current, [picked]: "" })); setPicked("");
        }}>Add invoice</button>
      </div>
      {Object.entries(amounts).map(([id, amount]) => <div key={id} className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-extrabold">Allocation for {labels.get(id) ?? "invoice"}
          <input className={workspaceInputClass} required inputMode="decimal" value={amount} onChange={event => setAmounts(current => ({ ...current, [id]: event.target.value }))} />
        </label>
        <button type="button" className={`${workspaceControlClass} shrink-0`} aria-label={`Remove ${labels.get(id) ?? "invoice"}`} onClick={() => {
          setAmounts(current => Object.fromEntries(Object.entries(current).filter(([invoiceId]) => invoiceId !== id)));
        }}>Remove</button>
      </div>)}
      <label className="grid gap-1 text-xs font-extrabold">Reason for allocation
        <textarea required maxLength={500} className={`${workspaceInputClass} min-h-20 py-2`} value={reason} onChange={event => setReason(event.target.value)} />
      </label>
    </fieldset>}
    {(error || review?.quote.conflict) && <p role="alert" className="text-sm text-status-error-fg">{error || review?.quote.conflict}</p>}
    <div className="flex flex-wrap gap-2">
      {!conflict && <button type="submit" disabled={busy} className={workspacePrimaryClass}>{busy ? "Please wait…" : pendingAttempt ? "Retry same allocation" : review ? "Post allocation" : "Review allocation"}</button>}
      {review && <button type="button" className={workspaceControlClass} disabled={busy || Boolean(pendingAttempt)} onClick={() => { setReview(undefined); setError(""); }}>Edit allocation</button>}
      <button type="button" className={workspaceControlClass} disabled={busy || Boolean(pendingAttempt)} onClick={onCancel}>Back to deposit</button>
    </div>
  </form>;
}
