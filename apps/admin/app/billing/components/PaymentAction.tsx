import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspaceSearchPicker, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatMoney } from "../utils";
import { isPayable, supportsSingleInvoicePayment, type InvoiceRow } from "./BillingRecordDetails";

type Outcome =
  | { kind: "recorded"; amount: number; due: number; reference: string }
  | { kind: "unconfirmed"; reference: string; message: string }
  | { kind: "link"; url: string; amount: number };
const label = "grid gap-1 text-xs font-extrabold";

export function PaymentAction({ kind, schoolId, invoices, invoiceId, onClose }: {
  kind: "record" | "link"; schoolId: Id<"schools">; invoices: InvoiceRow[]; invoiceId?: string; onClose: () => void;
}) {
  const recording = kind === "record";
  const invoiceOptions = useMemo(() => invoices.filter(recording ? isPayable : supportsSingleInvoicePayment).map(row => ({
    id: row.invoice._id,
    searchText: `${row.studentName} ${row.invoice.invoiceNumber} ${row.className} ${row.termName} ${row.sessionName}`,
    row,
  })), [invoices, recording]);
  const [picked, setPicked] = useState(() => invoiceOptions.some(option => option.id === invoiceId) ? invoiceId ?? "" : "");
  const invoice = invoiceOptions.find(option => option.id === picked)?.row;
  const selected = invoice?.invoice;
  const olderUnpaid = recording && selected ? invoiceOptions.map(option => option.row.invoice).filter(bill =>
    bill.studentId === selected.studentId && bill._id !== selected._id &&
    ((bill.requiresOldestFirstPayment && !selected.requiresOldestFirstPayment) ||
      (bill.dueDate - selected.dueDate || bill.createdAt - selected.createdAt) < 0))
    .sort((a, b) => a.dueDate - b.dueDate || a.createdAt - b.createdAt || a._id.localeCompare(b._id)) : [];
  const oldest = olderUnpaid[0];
  const olderBalances = new Map<string, number>();
  for (const bill of olderUnpaid) {
    olderBalances.set(bill.currency, (olderBalances.get(bill.currency) ?? 0) + Math.round(bill.balanceDue * 100));
  }
  const [amount, setAmount] = useState(() => recording ? "" : invoice?.invoice.balanceDue.toString() ?? "");
  const [reference, setReference] = useState({ value: "", generated: false });
  const referenceInput = useRef<HTMLInputElement>(null);
  const referenceHelpId = useId();
  const [method, setMethod] = useState<"cash" | "bank_transfer">("cash");
  const [notes, setNotes] = useState("");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState<"copied" | "failed">();
  const recordPayment = useMutation(api.functions.billing.recordManualPayment);
  const createLink = useAction(api.functions.billing.initializeOnlinePayment);
  const checkout = useQuery(api.functions.academic.splitBilling.getInvoiceSplitPreview,
    recording || !invoice || !supportsSingleInvoicePayment(invoice) ? "skip" : { schoolId, invoiceId: invoice.invoice._id as Id<"studentInvoices"> });
  const partialMinimum = checkout?.breakdown.minimumPartialPaymentKobo;
  const linkMinimum = partialMinimum != null ? partialMinimum / 100 : invoice?.invoice.balanceDue;

  const currency = invoice?.invoice.currency;
  const money = (value: number) => currency ? formatMoney(value, currency) : value.toLocaleString("en-NG");
  const title = outcome?.kind === "recorded" ? "Payment recorded" : outcome?.kind === "unconfirmed" ? "Payment recording not confirmed"
    : outcome?.kind === "link" ? "Payment link ready" : recording ? "Record payment" : "Create payment link";

  function changeReferenceMode() {
    if (submitting.current || outcome || (!reference.generated && reference.value.trim())) return;
    setError("");
    if (reference.generated) {
      setReference({ value: "", generated: false });
      referenceInput.current?.focus();
    } else {
      setReference({ value: `REC-${crypto.randomUUID().toUpperCase()}`, generated: true });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice || submitting.current || outcome) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || (!recording && (!checkout?.quote || (linkMinimum !== undefined && value < linkMinimum)))) return;
    const invoiceId = invoice.invoice._id as Id<"studentInvoices">;
    const enteredReference = reference.value.trim();
    if (recording && !enteredReference) { setError("Enter the receipt or transfer reference."); return; }
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      if (recording) {
        const result = await recordPayment({ schoolId, invoiceId, reference: enteredReference, amountReceived: value, paymentMethod: method, notes: notes.trim() || undefined });
        if (result.payment.status !== "successful" && result.payment.status !== "reconciled") {
          setOutcome({ kind: "unconfirmed", reference: enteredReference, message: "The payment was not confirmed as recorded." });
        } else {
          setOutcome({ kind: "recorded", amount: result.payment.amountApplied, due: result.invoice.balanceDue, reference: result.payment.reference });
        }
      } else {
        const result = await createLink({ schoolId, invoiceId, amount: value, email: email.trim(), description: `Payment for ${invoice.invoice.invoiceNumber}`, callbackUrl: `${window.location.origin}/payments/paystack/return` });
        const url = result.authorizationUrl ? new URL(result.authorizationUrl) : null;
        if (url?.protocol !== "https:") throw new Error("Paystack did not return a checkout link.");
        setOutcome({ kind: "link", url: url.href, amount: value });
      }
    } catch (cause) {
      if (recording) setOutcome({ kind: "unconfirmed", reference: enteredReference, message: getUserFacingErrorMessage(cause, "The payment was not confirmed as recorded.") });
      else setError(getUserFacingErrorMessage(cause, "The payment link couldn't be created."));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <WorkspaceDialog title={title} description={invoice?.invoice.invoiceNumber} placement="right" wide closeDisabled={pending} onClose={onClose}>
    {outcome?.kind === "recorded" ? <div className="grid gap-3">
      <p role="status" className="rounded-lg border border-status-success-border bg-status-success-bg p-3 text-sm text-status-success-fg">
        {outcome.amount > 0 ? `${money(outcome.amount)} applied to ${invoice?.invoice.invoiceNumber ?? "the invoice"}.` : "The payment was recorded. No amount was applied to the invoice."}
      </p>
      <WorkspaceDetail title="Updated invoice balance" rows={[["Learner", invoice?.studentName ?? ""], ["Receipt reference", outcome.reference], ["Method", method === "cash" ? "Cash" : "Bank transfer"], ["Amount applied", money(outcome.amount)], ["Still due", money(outcome.due)]]} />
      <button type="button" className={workspacePrimaryClass} onClick={onClose}>Back to Payments</button>
    </div> : outcome?.kind === "link" ? <div className="grid gap-3">
      <p role="status" className="rounded-lg border border-status-success-border bg-status-success-bg p-3 text-sm text-status-success-fg">Copy the link to share with the payer. Creating a link does not record a payment.</p>
      <WorkspaceDetail title="Checkout link" description={invoice && `${invoice.studentName} · ${invoice.invoice.invoiceNumber} · ${invoice.className}`} rows={[["Amount requested", money(outcome.amount)], ["Invoice still due", invoice ? money(invoice.invoice.balanceDue) : "Unavailable"]]}>
        <p className="my-2 rounded-md bg-ui-surface-subtle p-2 text-xs font-semibold [overflow-wrap:anywhere]">{outcome.url}</p>
        <div className="flex flex-wrap gap-2"><button type="button" className={workspacePrimaryClass} onClick={async () => {
          try { await navigator.clipboard.writeText(outcome.url); setCopyState("copied"); }
          catch { setCopyState("failed"); }
        }}>Copy link</button><a href={outcome.url} target="_blank" rel="noreferrer" className={workspaceControlClass}>Open checkout</a></div>
        {copyState && <p role="status" className="mt-2 text-xs text-ui-fg-muted">{copyState === "copied" ? "Link copied." : "Couldn't copy the link. Select and copy the address above."}</p>}
      </WorkspaceDetail>
    </div> : <form onSubmit={submit} className="grid gap-3">
      {outcome?.kind === "unconfirmed" ? <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg">
        <p>{outcome.message}</p><p className="mt-1">Check Payments for <strong>{outcome.reference}</strong> before trying again. Do not enter a new reference.</p>
      </div> : <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
        <h3 className="text-[17px] font-extrabold">{recording ? "Record a payment you've received" : "Create a Paystack checkout link"}</h3>
        <p className="text-xs text-ui-fg-muted">{recording ? "Use this form for cash or bank transfer already received. It doesn't move money." : "Creating a link does not change the invoice balance."}</p>
      </div>}
      {error && <p role="alert" className="text-xs text-status-error-fg">{error}</p>}
      <fieldset disabled={pending || Boolean(outcome)} className="grid min-w-0 gap-3">
        <WorkspaceSearchPicker label="Invoice" placeholder="Search by name, invoice number, class or term"
          options={invoiceOptions} selected={invoice && { id: picked, label: `${invoice.studentName} · ${invoice.invoice.invoiceNumber}` }}
          disabled={pending || Boolean(outcome)} onChange={option => {
            if ((option?.id ?? "") === picked) return;
            setPicked(option?.id ?? "");
            setAmount(recording ? "" : option?.row.invoice.balanceDue.toString() ?? "");
            setError("");
          }} renderOption={({ row }) => <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-0 flex-1 basis-40 break-words">
              <p className="text-sm font-bold">{row.studentName}</p>
              <p className="text-xs text-ui-fg-muted">{row.invoice.invoiceNumber} · {row.className} · {row.termName} · {row.sessionName}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold tabular-nums">{formatMoney(row.invoice.balanceDue, row.invoice.currency)} due</span>
              {(row.invoice.requiresOldestFirstPayment || row.invoice.status === "overdue") && <StatusBadge label="Past due" tone="error" borderStyle="dotted" />}
            </div>
          </div>} />
        {invoice && <div className="flex flex-wrap items-center gap-1.5 text-xs text-ui-fg-muted">
          <span>{invoice.className} · {invoice.termName} · {invoice.sessionName} · {money(invoice.invoice.balanceDue)} due</span>
          {(invoice.invoice.requiresOldestFirstPayment || invoice.invoice.status === "overdue") && <StatusBadge label="Past due" tone="error" borderStyle="dotted" />}
        </div>}
        {oldest && !outcome && <div className="grid justify-items-start gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
          <p role="status" className="text-xs text-ui-fg-muted">Manual payments apply only to the selected invoice. This learner also has older unpaid bills ({[...olderBalances].map(([currency, minor]) => formatMoney(minor / 100, currency)).join(" + ")} due).</p>
          <button type="button" className={workspaceControlClass} onClick={() => {
            setPicked(oldest._id);
            setAmount("");
            setError("");
          }}>Switch to oldest unpaid bill</button>
        </div>}
        <div className={`grid gap-2 ${recording ? "grid-cols-2" : ""}`}>
          {recording && <label className={label}>Payment method<select className={workspaceInputClass} value={method} onChange={event => setMethod(event.target.value === "bank_transfer" ? "bank_transfer" : "cash")}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label>}
          <label className={label}>{recording ? "Amount received" : "Amount to request"}{currency && ` (${currency})`}<input className={workspaceInputClass} type="number" inputMode="decimal" min={recording ? 0.01 : linkMinimum} max={recording ? undefined : invoice?.invoice.balanceDue} step="0.01" required value={amount} onChange={event => setAmount(event.target.value)} /></label>
        </div>
        {!recording && invoice && <p className="text-xs text-ui-fg-muted">
          {checkout?.quote ? partialMinimum != null ? `Minimum part payment: ${money(partialMinimum / 100)}.` : "This invoice can only be paid in full."
            : checkout === undefined ? "Checking the payment options…" : checkout?.error ?? "Payment options are unavailable."}
        </p>}
        {recording ? <>
          <div className="grid min-w-0 gap-1">
            <div className="flex items-end gap-2">
              <label className={`${label} min-w-0 flex-1`}>
                {reference.generated ? "Melo reference" : "Receipt or transfer reference"}
                <input ref={referenceInput} className={workspaceInputClass} aria-describedby={referenceHelpId}
                  required={!reference.generated} readOnly={reference.generated}
                  value={outcome?.kind === "unconfirmed" ? outcome.reference : reference.value}
                  onChange={event => setReference({ value: event.target.value, generated: false })} />
              </label>
              {!outcome && <button type="button" className={`${workspaceControlClass} shrink-0`}
                disabled={!reference.generated && Boolean(reference.value.trim())} onClick={changeReferenceMode}>
                {reference.generated ? "Use actual reference" : "Generate reference"}
              </button>}
            </div>
            <p id={referenceHelpId} role="status" className="text-xs font-medium text-ui-fg-muted">
              {outcome?.kind === "unconfirmed" ? "This is the reference you submitted."
                : reference.generated ? "Melo generated this reference. It is not proof of payment, and generating it does not record a payment."
                : "Use the cash receipt number or bank transfer reference if you have one. A Melo reference is not proof of payment."}
            </p>
          </div>
          <label className={label}>Notes (optional)<textarea className={`${workspaceInputClass} min-h-20 py-2`} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </> : <label className={label}>Payer email<input className={workspaceInputClass} type="email" required value={email} onChange={event => setEmail(event.target.value)} /></label>}
      </fieldset>
      {outcome?.kind === "unconfirmed" ? <button type="button" className={workspaceControlClass} onClick={onClose}>Back to Payments</button> : <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || !invoice || (!recording && !checkout?.quote)} className={`${workspacePrimaryClass} flex-1`}>{pending ? (recording ? "Recording…" : "Creating link…") : recording ? "Record payment" : "Create payment link"}</button>
        <button type="button" disabled={pending} className={`${workspaceControlClass} flex-1`} onClick={onClose}>Cancel</button>
      </div>}
    </form>}
  </WorkspaceDialog>;
}
