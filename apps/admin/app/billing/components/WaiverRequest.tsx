import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";
import type { InvoiceRow } from "./BillingRecordDetails";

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

export function WaiverRequest({ schoolId, row, onClose }: {
  schoolId: Id<"schools">; row: InvoiceRow; onClose: () => void;
}) {
  const client = useConvex();
  const request = useMutation(approvals.requestReliefApproval);
  const apply = useMutation(approvals.applyInvoiceReductionDirectly);
  const [kind, setKind] = useState<"waiver" | "discount">("waiver");
  const [mode, setMode] = useState<"fixed" | "percentage">("fixed");
  const [amount, setAmount] = useState("");
  const [categories, setCategories] = useState<ReductionCategory[]>([...reductionCategories]);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ quote: Quote; key: string }>();
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<"applied" | "requested">();
  const [error, setError] = useState("");
  const running = useRef(false);
  const { _id, invoiceNumber, currency } = row.invoice;
  const money = (minor: number) => formatBillingMinor(minor, currency);
  const directVersion = review?.quote.directPolicyVersion ?? null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || done || review?.quote.row.conflict) return;
    const parsed = parseBillingMinor(amount);
    if (!reason.trim() || !parsed) {
      setError("Enter a positive amount or percentage with up to two decimals and give a reason.");
      return;
    }
    let calculation: Input["calculation"];
    if (mode === "percentage" && parsed <= 10_000 && categories.length) calculation = { mode, rateBps: parsed, categories };
    else if (mode === "fixed") calculation = { mode, amountMinor: parsed };
    else { setError("Choose the eligible fees and enter a percentage no higher than 100."); return; }
    running.current = true;
    setPending(true);
    setError("");
    try {
      if (review) {
        const { input, reviewedVersion } = review.quote.snapshot;
        if (directVersion !== null) {
          await apply({ schoolId, input, reviewedVersion, policyVersion: directVersion, reason: reason.trim(), idempotencyKey: review.key });
          setDone("applied");
        } else {
          await request({ schoolId, relief: { kind: "invoice_reduction", input, reviewedVersion }, reason: reason.trim(), idempotencyKey: review.key });
          setDone("requested");
        }
      } else {
        const input = { invoiceId: _id as Id<"studentInvoices">, kind, calculation };
        const quote = await client.query(approvals.previewInvoiceReduction, { schoolId, input });
        setReview({ quote, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, review ? "The change wasn't confirmed. Check this invoice or try again from this review." : "The reduction preview is unavailable."));
    } finally { running.current = false; setPending(false); }
  }

  const quote = review?.quote;
  const reductionName = kind === "discount" ? "Student discount" : "Waiver";
  return <WorkspaceDialog title="Reduce invoice" description={`${invoiceNumber} · ${row.studentName}`} placement="right" wide closeDisabled={pending} onClose={onClose}>
    {done ? <div className="grid gap-3">
      <p role="status" className={`rounded-lg border p-3 text-sm ${done === "applied" ? "border-status-success-border bg-status-success-bg text-status-success-fg" : "border-dashed border-status-warning-border bg-status-warning-bg text-status-warning-fg"}`}>
        {done === "applied" ? "Reduction applied." : "Reduction requested. The invoice balance changes only if another staff member approves it."}
      </p>
      <button type="button" className={workspaceControlClass} onClick={onClose}>Back to invoice</button>
    </div> : <form onSubmit={submit} className="grid gap-3">
      <WorkspaceDetail title={quote ? reductionName : "School fee reduction"} description="A reduction changes what the family owes. It is not a payment." rows={quote ? [
        ["Amount due at review", money(quote.row.beforeMinor)],
        ...(quote.snapshot.baseMinor !== undefined ? [["Eligible school fees remaining", money(quote.snapshot.baseMinor)] as [string, string]] : []),
        ...(quote.eligibleCategories ? [["Fees included", quote.eligibleCategories.join(", ")] as [string, string]] : []),
        ...(quote.snapshot.rateBps !== undefined ? [["Rate", `${quote.snapshot.rateBps / 100}%`] as [string, string]] : []),
        ...(!quote.row.conflict ? [["Reduction amount", money(quote.row.amountMinor)], ["Amount due after reduction", money(quote.row.afterMinor)]] as [string, string][] : []),
        ["Reason", reason.trim()],
      ] : undefined} />
      {quote?.row.conflict && <p role="alert" className="text-sm text-status-error-fg">{quote.row.conflict}</p>}
      {quote && !quote.row.conflict && directVersion === null && <p className="text-sm text-ui-fg-muted">
        {quote.directStatus === "not_enabled" ? "Direct apply is off. Another staff member must approve this request."
          : quote.directStatus === "above_cap" ? "This reduction is above the direct apply cap. Another staff member must approve it." : "This reduction requires a separate approver."}
      </p>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {!quote && <fieldset className="grid min-w-0 gap-3" disabled={pending}>
        <label className={label}>Reduction type
          <select className={workspaceInputClass} value={kind} onChange={event => {
            setKind(event.target.value === "discount" ? "discount" : "waiver");
          }}><option value="waiver">Waiver</option><option value="discount">Student discount</option></select>
        </label>
        <label className={label}>How to calculate
          <select className={workspaceInputClass} value={mode} onChange={event => { setMode(event.target.value === "percentage" ? "percentage" : "fixed"); setAmount(""); }}>
            <option value="fixed">Fixed amount</option><option value="percentage">Percentage</option>
          </select>
        </label>
        <label className={label}>{mode === "fixed" ? `${reductionName} amount (${currency})` : "Percentage (%)"}
          <input className={workspaceInputClass} inputMode="decimal" required value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        {mode === "percentage" && <ReductionFeeChoices value={categories} onChange={setCategories} />}
        <label className={label}>Reason for reduction
          <textarea className={`${workspaceInputClass} min-h-20 py-2`} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
      </fieldset>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || Boolean(quote?.row.conflict)} className={workspacePrimaryClass}>
          {pending ? "Please wait…" : quote ? (directVersion !== null ? "Apply reduction" : "Request approval") : "Review reduction"}
        </button>
        {quote && <button type="button" disabled={pending} className={workspaceControlClass} onClick={() => { setReview(undefined); setError(""); }}>Edit reduction</button>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
