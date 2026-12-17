import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { appToast } from "@school/shared/toast";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import type { InvoiceRow } from "./BillingRecordDetails";
import { studentWorkspaceHref } from "../../academic/students/student-workspace-links";

const approvals = api.functions.billingApprovals;
type Quote = FunctionReturnType<typeof approvals.previewInvoiceReduction>;
type Input = FunctionArgs<typeof approvals.previewInvoiceReduction>["input"];
export const reductionCategories = ["tuition", "boarding", "transport", "exam", "activity", "other"] as const;
export type ReductionCategory = (typeof reductionCategories)[number];
const label = "grid gap-1 text-xs font-extrabold";

export function ReductionFeeChoices({ value, onChange }: { value: ReductionCategory[]; onChange: (items: ReductionCategory[]) => void }) {
  return <fieldset className="grid min-w-0 gap-1 rounded-lg border border-ui-border p-2 text-xs">
    <legend className="px-1 font-extrabold">Eligible school fees</legend>
    <div className="grid grid-cols-2 gap-x-2">
      {reductionCategories.map(category => <label key={category} className="flex min-h-11 items-center gap-2 capitalize">
        <input type="checkbox" checked={value.includes(category)} onChange={event => onChange(event.target.checked ? [...value, category] : value.filter(item => item !== category))} />{category}
      </label>)}
    </div>
  </fieldset>;
}

export function WaiverRequest({ schoolId, row, onClose, onSetupDirect }: {
  schoolId: Id<"schools">; row: InvoiceRow; onClose: () => void; onSetupDirect?: () => void;
}) {
  const client = useConvex();
  const request = useMutation(approvals.requestReliefApproval);
  const apply = useMutation(approvals.applyInvoiceReductionDirectly);
  const [kind, setKind] = useState<"waiver" | "discount" | "sibling">("waiver");
  const [selected, setSelected] = useState<Id<"studentInvoices">[]>();
  const [mode, setMode] = useState<"fixed" | "percentage">("fixed");
  const [amount, setAmount] = useState("");
  const [categories, setCategories] = useState<ReductionCategory[]>([...reductionCategories]);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ quote: Quote; key: string }>();
  const [pending, setPending] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const { _id, invoiceNumber, currency } = row.invoice;
  const money = (minor: number) => formatBillingMinor(minor, currency);
  const quote = review?.quote;
  const directVersion = quote?.directPolicyVersion ?? null;
  const reviewedSelection = quote?.snapshot.input.calculation.mode === "sibling" ? quote.snapshot.input.calculation.selectedInvoiceIds : undefined;
  const selectionChanged = quote?.siblingScope === "student" && JSON.stringify(selected) !== JSON.stringify(reviewedSelection);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || requested || (quote?.row.conflict && !selectionChanged)) return;
    const parsed = parseBillingMinor(amount);
    if (!reason.trim() || (kind !== "sibling" && !parsed)) {
      setError("Enter a positive amount or percentage with up to two decimals and give a reason.");
      return;
    }
    let calculation: Input["calculation"];
    if (kind === "sibling") {
      if (selected && !selected.length) { setError("Choose at least one invoice to review."); return; }
      calculation = { mode: "sibling", selectedInvoiceIds: selected };
    } else if (mode === "percentage" && parsed && parsed <= 10_000 && categories.length) calculation = { mode, rateBps: parsed, categories };
    else if (mode === "fixed" && parsed) calculation = { mode, amountMinor: parsed };
    else { setError("Choose the eligible fees and enter a percentage no higher than 100."); return; }
    running.current = true;
    setPending(true);
    setError("");
    try {
      if (review && !selectionChanged) {
        const { input, reviewedVersion } = review.quote.snapshot;
        if (directVersion !== null) {
          await apply({ schoolId, input, reviewedVersion, policyVersion: directVersion, reason: reason.trim(), idempotencyKey: review.key });
          appToast.success("Reduction applied");
          onClose();
        } else {
          await request({ schoolId, relief: { kind: "invoice_reduction", input, reviewedVersion }, reason: reason.trim(), idempotencyKey: review.key });
          setRequested(true);
        }
      } else {
        const input = { invoiceId: _id as Id<"studentInvoices">, kind: kind === "sibling" ? "discount" as const : kind, calculation };
        const quote = await client.query(approvals.previewInvoiceReduction, { schoolId, input });
        setReview({ quote, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, review ? "The change wasn't confirmed. Check this invoice or try again from this review." : "The reduction preview is unavailable."));
    } finally { running.current = false; setPending(false); }
  }

  const reductionName = kind === "sibling" ? "Sibling discount" : kind === "discount" ? "Student discount" : "Waiver";
  const householdReviewHref = `${studentWorkspaceHref("editor", { schoolId: row.invoice.schoolId, studentId: row.invoice.studentId }, "family")}#parents-and-guardians`;
  return <WorkspaceDialog title="Reduce invoice" description={`${invoiceNumber} · ${row.studentName}`} placement="right" wide closeDisabled={pending} onClose={onClose}>
    {requested ? <div className="grid gap-3">
      <p role="status" className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
        Reduction requested. The invoice balance changes only if another staff member approves it.
      </p>
      <button type="button" className={workspaceControlClass} onClick={onClose}>Back to invoice</button>
    </div> : <form onSubmit={submit} className="grid gap-3">
      <WorkspaceDetail title={quote ? reductionName : "School fee reduction"} description="A reduction changes what the family owes. It is not a payment." rows={quote ? [
        ...(quote.siblingScope ? [["Calculate for", quote.siblingScope === "family" ? "The family's eligible fees" : "Each eligible student's bill"] as [string, string]] : [["Amount due at review", money(quote.row.beforeMinor)] as [string, string]]),
        ...(quote.snapshot.baseMinor !== undefined ? [["Eligible school fees remaining", money(quote.snapshot.baseMinor)] as [string, string]] : []),
        ...(quote.eligibleCategories ? [["School fee categories included", quote.eligibleCategories.join(", ")],
          ["Excluded", [...reductionCategories.filter(category => !quote.eligibleCategories?.includes(category)), "Melo fees", "provider fees"].join(", ")]] as [string, string][] : []),
        ...(quote.snapshot.rateBps !== undefined ? [["Rate", `${quote.snapshot.rateBps / 100}%`] as [string, string]] : []),
        ...(quote.tierMinimum && quote.householdCount ? [["Matched tier", `${quote.tierMinimum}${quote.tierMinimum === 5 ? "+" : ""} children · ${quote.householdCount} enrolled`]] as [string, string][] : []),
        ...(!quote.row.conflict && !selectionChanged ? [["Reduction amount", money(quote.row.amountMinor)],
          ...(quote.siblingScope ? (quote.rows ?? []).map(item => [item.invoiceNumber, `${money(item.beforeMinor)} due · ${money(item.amountMinor)} discount · ${money(item.afterMinor)} left`])
            : [["Amount due after reduction", money(quote.row.afterMinor)]])] as [string, string][] : []),
        ["Reason", reason.trim()],
      ] : undefined} />
      {quote?.row.conflict && <p role="alert" className="text-sm text-status-error-fg">{quote.row.conflict}</p>}
      {kind === "sibling" && quote?.row.conflict && quote.canReviewHousehold &&
        <Link className={`${workspaceControlClass} justify-self-start`} href={householdReviewHref}>Review parents and guardians</Link>}
      {quote?.siblingScope === "student" && quote.candidates.length > 0 && <fieldset className="grid gap-1" disabled={pending}>
        <legend className="text-xs font-extrabold">Invoices to review</legend>
        {quote.candidates.map(item => <label key={item.invoiceId} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={(selected ?? [_id]).includes(item.invoiceId)} onChange={event => {
            const current = selected ?? quote.rows.map(target => target.invoiceId);
            setSelected(event.target.checked ? [...current, item.invoiceId] : current.filter(id => id !== item.invoiceId));
          }} />{item.invoiceNumber}
        </label>)}
      </fieldset>}
      {quote && !quote.row.conflict && directVersion === null && <p className="text-sm text-ui-fg-muted">
        {quote.directStatus === "not_enabled" ? "Direct apply is off. Another staff member must approve this request."
          : quote.directStatus === "above_cap" ? "This reduction is above the direct apply cap. Another staff member must approve it." : "This reduction requires a separate approver."}
      </p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {!quote && <fieldset className="grid min-w-0 gap-3" disabled={pending}>
        <label className={label}>Reduction type
          <select className={workspaceInputClass} value={kind} onChange={event => {
            setKind(event.target.value === "sibling" ? "sibling" : event.target.value === "discount" ? "discount" : "waiver");
            setSelected(undefined);
          }}><option value="waiver">Waiver</option><option value="discount">Student discount</option><option value="sibling">Sibling discount</option></select>
        </label>
        {kind === "sibling" ? <p className="text-sm text-ui-fg-muted">The school rule uses active students linked to the same household. Matching names or emails are not enough.</p> : <>
        <label className={label}>How to calculate
          <select className={workspaceInputClass} value={mode} onChange={event => { setMode(event.target.value === "percentage" ? "percentage" : "fixed"); setAmount(""); }}>
            <option value="fixed">Fixed amount</option><option value="percentage">Percentage</option>
          </select>
        </label>
        <label className={label}>{mode === "fixed" ? `${reductionName} amount (${currency})` : "Percentage (%)"}
          <input className={workspaceInputClass} inputMode="decimal" required value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        {mode === "percentage" && <ReductionFeeChoices value={categories} onChange={setCategories} />}
        </>}
        <label className={label}>Reason for reduction
          <textarea className={`${workspaceInputClass} min-h-20 py-2`} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
      </fieldset>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || Boolean(quote?.row.conflict && !selectionChanged)} className={workspacePrimaryClass}>
          {pending ? "Please wait…" : quote && !selectionChanged ? (directVersion !== null ? "Apply reduction" : "Request approval") : "Review reduction"}
        </button>
        {quote && <button type="button" disabled={pending} className={workspaceControlClass} onClick={() => { setReview(undefined); setSelected(undefined); setError(""); }}>Edit reduction</button>}
        {onSetupDirect && <a className={workspaceControlClass} href="#direct-apply" onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onSetupDirect();
        }}>Set up direct apply</a>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
