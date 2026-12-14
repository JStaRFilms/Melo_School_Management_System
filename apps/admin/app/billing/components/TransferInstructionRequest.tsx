import { useState } from "react";
import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const transfer = api.functions.billingTransferInstructions;
type ReviewInput = FunctionArgs<typeof transfer.previewFillMissingTransferInstructions>;
type Preview = Extract<FunctionReturnType<typeof transfer.previewFillMissingTransferInstructions>, { status: "ready" }>;

const invoiceStates = { eligible: "Missing transfer details", alreadyHasInstructions: "Already has transfer details",
  paid: "Paid", cancelledOrDraft: "Cancelled or draft", other: "Not payable" };

export function TransferInstructionSummary({ counts, destination, targets }: Pick<Preview, "counts" | "destination"> & {
  targets: Pick<Preview["targets"][number], "invoiceId" | "invoiceNumber">[];
}) {
  return <WorkspaceDetail title="Transfer details"
    rows={[["Before", "No transfer details saved"], ["After approval", `${destination.bankName} · ${destination.maskedAccountNumber} · ${destination.accountName}`],
      ["Invoices to update", counts.eligible], ["Already have details", counts.alreadyHasInstructions], ["Paid", counts.paid],
      ["Cancelled or draft", counts.cancelledOrDraft], ["Other invoices not payable", counts.other]]}>
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">See the exact invoice list</summary>
      <ul className="max-h-60 overflow-y-auto divide-y divide-ui-border">
        {targets.map(invoice => <li key={invoice.invoiceId} className="py-2">{invoice.invoiceNumber}</li>)}
      </ul>
    </details>
    <p className="text-sm text-ui-fg-muted">Invoice amounts, payments, receipts and online payment options stay the same. Previously downloaded PDFs do not change.</p>
  </WorkspaceDetail>;
}

export function TransferInstructionRequest({ schoolId, branchName, busy, setBusy, onRequested }: {
  schoolId: Id<"schools">; branchName: string; busy: boolean; setBusy: (busy: boolean) => void;
  onRequested: (id: Id<"transferInstructionProposals">) => void;
}) {
  const [termId, setTermId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [mode, setMode] = useState<"all" | "selected">("all");
  const [selected, setSelected] = useState<Id<"studentInvoices">[]>([]);
  const [review, setReview] = useState<{ preview: Preview; input: ReviewInput; key: string }>();
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const convex = useConvex();
  const request = useMutation(transfer.requestFillMissingTransferInstructions);
  const options = useQuery(transfer.listTransferInstructionOptions, { schoolId });
  const term = options?.periods.find(item => item.termId === termId);
  const account = options?.accounts.find(item => item.bankAccountId === accountId);
  const scope = term && account ? { schoolId, sessionId: term.sessionId, termId: term.termId, currency: account.currency } : undefined;
  const candidates = usePaginatedQuery(transfer.listTransferInstructionInvoices,
    mode === "selected" && scope && !review ? { scope } : "skip", { initialNumItems: 25 });
  const input = scope && account ? { scope, bankAccountId: account.bankAccountId,
    selection: mode === "all" ? { mode } : { mode, invoiceIds: selected } } : undefined;

  async function reviewInvoices() {
    if (!input || busy) return;
    setBusy(true);
    setError("");
    try {
      const preview = await convex.query(transfer.previewFillMissingTransferInstructions, input);
      if (preview.status === "over_limit") {
        setError(`Too many invoices to review together. Choose up to ${preview.limit} invoices instead.`);
      } else setReview({ preview, input, key: crypto.randomUUID() });
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The invoices couldn't be reviewed. Try again."));
    } finally { setBusy(false); }
  }

  async function sendRequest() {
    if (!review || busy || !reason.trim()) return;
    setBusy(true);
    setSubmitted(true);
    setError("");
    try {
      const id = await request({ ...review.input, reviewedVersion: review.preview.reviewedVersion, targets: review.preview.targets,
        reason, idempotencyKey: review.key });
      onRequested(id);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The request wasn't confirmed. Check it before starting another request."));
    } finally { setBusy(false); }
  }

  return <div className="grid gap-4">
    {!options && <p role="status">Loading terms and bank accounts…</p>}
    {options && !options.accounts.length && !review && <p>No active bank accounts are available for this branch.</p>}
    {review ? <>
      <WorkspaceDetail title="Request scope" rows={[["School and branch", branchName], ["Term", review.preview.termLabel],
        ["Currency", review.input.scope.currency], ["Selection", review.input.selection.mode === "all" ? "All matching invoices" : "Choose invoices"]]} />
      <TransferInstructionSummary {...review.preview} />
      {!review.preview.targets.length && <p role="status">No invoices in this review can be updated.</p>}
      <label className="grid gap-1 text-sm font-semibold">Reason for the update
        <textarea className={`${workspaceInputClass} min-h-20 py-2`} value={reason} maxLength={500} required disabled={submitted}
          onChange={event => setReason(event.target.value)} />
      </label>
      <p className="text-sm text-ui-fg-muted">A different authorized approver must review these exact invoices and bank details. Sending the request does not change any invoice.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspacePrimaryClass} onClick={() => void sendRequest()}
          disabled={busy || !review.preview.targets.length || !reason.trim()}>{busy ? "Sending…" : submitted ? "Check request" : "Send for approval"}</button>
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => {
          setReview(undefined); setSubmitted(false); setError("");
        }}>Back to invoice selection</button>
      </div>
    </> : <>
      <p className="text-sm text-ui-fg-muted">School and branch: {branchName}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">Term
          <select className={workspaceInputClass} value={termId} disabled={busy || !options?.periods.length} onChange={event => {
            setTermId(event.target.value); setSelected([]); setError("");
          }}>
            <option value="">{options && !options.periods.length ? "No terms available" : "Choose a term"}</option>
            {options?.periods.map(item => <option key={item.termId} value={item.termId}>{item.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">Destination bank account
          <select className={workspaceInputClass} value={accountId} disabled={busy || !options?.accounts.length} onChange={event => {
            const next = options?.accounts.find(item => item.bankAccountId === event.target.value);
            if (next?.currency !== account?.currency) setSelected([]);
            setAccountId(event.target.value); setError("");
          }}>
            <option value="">Choose a bank account</option>
            {options?.accounts.map(item => <option key={item.bankAccountId} value={item.bankAccountId}>{item.label} · {item.currency}</option>)}
          </select>
        </label>
      </div>
      <fieldset disabled={busy} className="text-sm">
        <legend className="font-extrabold">Which invoices?</legend>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="transfer-invoice-mode" checked={mode === "all"}
          onChange={() => { setMode("all"); setError(""); }} />All matching invoices</label>
        <label className="flex min-h-11 items-center gap-2"><input type="radio" name="transfer-invoice-mode" checked={mode === "selected"}
          onChange={() => { setMode("selected"); setError(""); }} />Choose invoices</label>
      </fieldset>
      {mode === "all" && <p className="text-sm text-ui-fg-muted">Review invoices in this branch, term and currency across all pages.</p>}
      {mode === "selected" && scope && <div className="space-y-2">
        <p role="status" className="text-sm text-ui-fg-muted">{selected.length} selected</p>
        {candidates.status === "LoadingFirstPage" && <p role="status">Loading invoices…</p>}
        {candidates.status === "Exhausted" && !candidates.results.length && <p>No invoices match this term and currency.</p>}
        <ul className="max-h-60 overflow-y-auto divide-y divide-ui-border">
          {candidates.results.map(invoice => <li key={invoice.invoiceId}>
            <label className="flex min-h-11 flex-wrap items-center gap-x-2 py-2 text-sm">
              <input type="checkbox" checked={selected.includes(invoice.invoiceId)} disabled={busy} onChange={event =>
                setSelected(items => event.target.checked ? [...items, invoice.invoiceId] : items.filter(id => id !== invoice.invoiceId))} />
              {invoice.invoiceNumber}<span className="ml-auto text-ui-fg-muted">{invoiceStates[invoice.state]}</span>
            </label>
          </li>)}
        </ul>
        {(candidates.status === "CanLoadMore" || candidates.status === "LoadingMore") && <button type="button" className={workspaceControlClass}
          disabled={busy || candidates.status === "LoadingMore"} onClick={() => candidates.loadMore(25)}>
          {candidates.status === "LoadingMore" ? "Loading more invoices…" : "Load more invoices"}</button>}
      </div>}
      <button type="button" className={`${workspacePrimaryClass} justify-self-start`} disabled={busy || !input || (mode === "selected" && !selected.length)}
        onClick={() => void reviewInvoices()}>{busy ? "Reviewing invoices…" : "Review invoices"}</button>
    </>}
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
  </div>;
}
