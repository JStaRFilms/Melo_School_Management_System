import { useMemo, useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import { readSponsorAllocationAttempt, type SponsorAllocationAttempt } from "../sponsor-allocation-recovery";
import { isPayable, supportsSingleInvoicePayment, type InvoiceRow } from "./BillingRecordDetails";

const credits = api.functions.billingCredits;
const money = (minor: number) => formatBillingMinor(minor, "NGN");
type Target = { invoiceId: Id<"studentInvoices">; amountMinor: number };
type StudentBalance = { id: string; name: string; classes: Set<string>; dueMinor: number; rows: InvoiceRow[] };
const balanceMinor = (row: InvoiceRow) => Math.round(row.invoice.balanceDue * 100);
const chargeName = (row: InvoiceRow) => row.invoice.feePlanNameSnapshot || "School fees";
const chargePeriod = (row: InvoiceRow) => [row.termName, row.sessionName].filter(Boolean).join(" · ");

export function SponsorAllocation({ schoolId, creditId, storageKey, invoices, initialInvoiceId, remainingMinor, onCancel, onPosted, onBusy }: {
  schoolId: Id<"schools">; creditId: Id<"sponsorCredits">; storageKey: string; invoices: InvoiceRow[]; initialInvoiceId?: string;
  remainingMinor: number; onCancel: () => void; onPosted: () => void; onBusy: (busy: boolean) => void;
}) {
  const client = useConvex();
  const allocate = useMutation(credits.allocateSponsorCredit);
  const branchInvoices = useMemo(() => invoices.filter(row => row.invoice.schoolId === schoolId), [invoices, schoolId]);
  const [search, setSearch] = useState("");
  const [studentId, setStudentId] = useState<string | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const invoice = branchInvoices.find(row => row.invoice._id === initialInvoiceId && row.invoice.currency === "NGN" && supportsSingleInvoicePayment(row));
    return invoice ? { [invoice.invoice._id]: (Math.min(balanceMinor(invoice), remainingMinor) / 100).toFixed(2) } : {};
  });
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ quote: FunctionReturnType<typeof credits.previewSponsorAllocation>; targets: Target[]; key: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAttempt, setPendingAttempt] = useState(() => readSponsorAllocationAttempt(storageKey));
  const running = useRef(false);
  const byInvoice = useMemo(() => new Map(branchInvoices.map(row => [row.invoice._id, row])), [branchInvoices]);
  const students = useMemo(() => {
    const byId = new Map<string, StudentBalance>();
    for (const row of branchInvoices) {
      if (row.invoice.currency !== "NGN" || !isPayable(row)) continue;
      const id = row.invoice.studentId;
      const student = byId.get(id) ?? { id, name: row.studentName, classes: new Set<string>(), dueMinor: 0, rows: [] };
      if (row.className) student.classes.add(row.className);
      student.dueMinor += balanceMinor(row);
      student.rows.push(row);
      byId.set(id, student);
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [branchInvoices]);
  const needle = search.trim();
  const searchWords = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
  const matches = needle.length >= 2 && searchWords.length ? students.filter(student => {
    const name = student.name.toLowerCase();
    return searchWords.every(word => name.includes(word.toLowerCase()));
  }) : [];
  const student = students.find(row => row.id === studentId);
  const labelFor = (id: string) => {
    const row = byInvoice.get(id);
    return row ? `${row.studentName} · ${chargeName(row)} (${row.invoice.invoiceNumber})` : "Invoice";
  };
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
    if (!targets.length || !reason.trim()) { setError("Choose at least one charge and give a reason."); return; }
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
      rows={[...pendingAttempt.targets.map<[string, string]>(target => [labelFor(target.invoiceId), money(target.amountMinor)]), ["Reason", pendingAttempt.reason]]} />
      : review ? <WorkspaceDetail title="Review allocation" rows={[
      ["Available before allocation", money(review.quote.remainingMinor)],
      ...review.quote.rows.map<[string, string]>(row => [labelFor(row.invoiceId), row.conflict ??
        `${money(row.amountMinor)} applied · ${money(row.beforeMinor - row.amountMinor)} still due`]),
      ...(!conflict ? [["Credit left after posting", money(review.quote.remainingMinor - review.quote.totalMinor)] as [string, string]] : []),
      ["Reason", reason.trim()],
    ]} /> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <WorkspaceDetail title="Find a student">
        <div className="grid gap-2">
          <label className="grid gap-1 text-xs font-extrabold">Student search
            <input type="search" className={workspaceInputClass} value={search} maxLength={100} placeholder="Student name"
              onChange={event => { setSearch(event.target.value); setStudentId(null); }} />
          </label>
          {!studentId && needle.length < 2 && <p className="text-xs text-ui-fg-muted">Enter at least two characters to find students with outstanding naira charges.</p>}
          {!studentId && needle.length >= 2 && !matches.length && <p role="status" className="text-xs text-ui-fg-muted">No matching students with outstanding naira charges.</p>}
          {!studentId && matches.length > 10 && <p className="text-xs text-ui-fg-muted">Showing the first 10 matches. Enter more of the name to narrow the list.</p>}
          {!studentId && matches.length > 0 && <ul aria-label="Matching students" className="divide-y divide-ui-border">
            {matches.slice(0, 10).map(match => <li key={match.id}>
              <button type="button" className={`${workspaceControlClass} my-1 w-full justify-between gap-2 text-left`} onClick={() => setStudentId(match.id)}>
                <span className="min-w-0 break-words"><span className="block">{match.name}</span><span className="block font-normal text-ui-fg-muted">{[...match.classes].join(" · ")}</span></span>
                <span className="shrink-0 tabular-nums">{money(match.dueMinor)} due</span>
              </button>
            </li>)}
          </ul>}
          {studentId && !student && <p role="status" className="text-xs text-ui-fg-muted">No outstanding naira charges for this student.</p>}
        </div>
      </WorkspaceDetail>
      {student && <WorkspaceDetail title={student.name} description={[...student.classes].join(" · ")} rows={[["Outstanding balance (NGN)", money(student.dueMinor)]]}>
        <ul aria-label="Outstanding charges" className="divide-y divide-ui-border">
          {student.rows.map(row => {
            const id = row.invoice._id;
            const added = id in amounts;
            return <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
              <div className="min-w-0 break-words">
                <p className="font-extrabold">{chargeName(row)} · {money(balanceMinor(row))} due</p>
                <p className="text-ui-fg-muted">{chargePeriod(row)} · {row.invoice.invoiceNumber}</p>
              </div>
              {supportsSingleInvoicePayment(row) ? <button type="button" className={workspaceControlClass} disabled={added || Object.keys(amounts).length >= 50}
                onClick={() => setAmounts(current => ({ ...current, [id]: "" }))}>{added ? "Added" : "Add charge"}</button>
                : <p className="text-ui-fg-muted">Older charges must be paid first.</p>}
            </li>;
          })}
        </ul>
        {Object.keys(amounts).length >= 50 && <p role="status" className="text-xs text-ui-fg-muted">You can add up to 50 charges to one allocation.</p>}
      </WorkspaceDetail>}
      {Object.keys(amounts).length > 0 && <WorkspaceDetail title="Charges to cover">
        <div className="grid gap-3">
          {Object.entries(amounts).map(([id, amount]) => {
            const row = byInvoice.get(id);
            return <div key={id} className="flex items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-1 break-words text-xs font-extrabold">Amount for {row ? `${row.studentName} · ${chargeName(row)}` : "this charge"}
                {row && <span className="font-normal text-ui-fg-muted">{money(balanceMinor(row))} due · {chargePeriod(row)} · {row.invoice.invoiceNumber}</span>}
                <input className={workspaceInputClass} required inputMode="decimal" value={amount} onChange={event => setAmounts(current => ({ ...current, [id]: event.target.value }))} />
              </label>
              <button type="button" className={`${workspaceControlClass} shrink-0`} aria-label={`Remove ${labelFor(id)}`} onClick={() => {
                setAmounts(current => Object.fromEntries(Object.entries(current).filter(([invoiceId]) => invoiceId !== id)));
              }}>Remove</button>
            </div>;
          })}
        </div>
      </WorkspaceDetail>}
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
