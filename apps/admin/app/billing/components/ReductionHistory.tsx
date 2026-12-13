import { useRef, useState, type FormEvent } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { billingDate } from "./BillingRecordDetails";
import { formatBillingMinor } from "../utils";

const pageSize = 20;
const approvals = api.functions.billingApprovals;
const credits = api.functions.billingCredits;
const statuses = { pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", reversed: "Reversed", partly_reversed: "Partly reversed" };
const description = (kind: "waiver" | "discount", method: string) => kind === "waiver" ? "Waiver" : method === "sibling" ? "Sibling discount" : "Student discount";

export function OwnReductionHistory({ schoolId }: { schoolId: Id<"schools"> }) {
  const { results, status, loadMore } = usePaginatedQuery(approvals.listOwnReliefRequests, { schoolId }, { initialNumItems: pageSize });
  return <WorkspaceDetail title="My reduction requests" description="Only requests you sent in this school appear here.">
    {status === "LoadingFirstPage" && <p role="status">Loading your requests…</p>}
    {status === "Exhausted" && !results.length && <p className="text-sm text-ui-fg-muted">No reduction requests in this school.</p>}
    <ul className="divide-y divide-ui-border">
      {results.map(item => <li key={item.id} className="grid gap-1 py-2 text-sm [overflow-wrap:anywhere]">
        <p className="font-extrabold">{description(item.kind, item.method)}{item.targetCount !== null && item.targetCount > 1 ? ` · ${item.targetCount} invoices` : item.invoiceNumber && ` · ${item.invoiceNumber}`}</p>
        <p>{item.currency && item.amountMinor !== null && `${formatBillingMinor(item.amountMinor, item.currency)} · `}{billingDate(item.requestedAt, true)}</p>
        <p className="text-ui-fg-muted">{item.reason}</p>
        <StatusBadge label={statuses[item.status]} tone={item.status === "pending" ? "warning" : item.status === "approved" ? "success" : "neutral"}
          borderStyle={item.status === "pending" ? "dashed" : "solid"} />
      </li>)}
    </ul>
    {(status === "CanLoadMore" || status === "LoadingMore") && <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>Load more requests</button>}
  </WorkspaceDetail>;
}

export function AppliedReductionHistory({ schoolId, onReverse }: { schoolId: Id<"schools">; onReverse: (entryId: Id<"ledgerEntries">) => void }) {
  const { results, status, loadMore } = usePaginatedQuery(approvals.listAppliedInvoiceReductions, { schoolId }, { initialNumItems: pageSize });
  return <WorkspaceDetail title="Applied reductions" description="An approved reversal restores the balance without changing the original record.">
    {status === "LoadingFirstPage" && <p role="status">Loading applied reductions…</p>}
    {status === "Exhausted" && !results.length && <p className="text-sm text-ui-fg-muted">No reductions have been applied.</p>}
    <ul className="divide-y divide-ui-border">
      {results.map(item => <li key={item.entryId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm [overflow-wrap:anywhere]">
        <div className="min-w-0"><p className="font-extrabold">{description(item.kind, item.method)}{item.invoiceNumber && ` · ${item.invoiceNumber}`}</p>
          <p>{formatBillingMinor(item.amountMinor, item.currency)} · {billingDate(item.recordedAt, true)}</p>
          <p className="text-ui-fg-muted">{item.reason}</p></div>
        {item.reversed ? <StatusBadge label="Reversed" /> : <button type="button" className={workspaceControlClass} onClick={() => onReverse(item.entryId)}>Review reversal</button>}
      </li>)}
    </ul>
    {(status === "CanLoadMore" || status === "LoadingMore") && <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>Load more reductions</button>}
  </WorkspaceDetail>;
}

export function ReductionReversal({ schoolId, entryId, onClose }: { schoolId: Id<"schools">; entryId: Id<"ledgerEntries">; onClose: () => void }) {
  const preview = useQuery(credits.previewLedgerReversal, { schoolId, entryId });
  const reverse = useMutation(credits.reverseLedgerEntry);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const attempt = useRef<{ key: string; reason: string }>();
  const eligible = preview && (preview.entry.kind === "waiver" || preview.entry.kind === "discount");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!eligible || preview.alreadyReversed || running.current || !reason.trim()) return;
    if (attempt.current?.reason !== reason.trim()) attempt.current = { key: crypto.randomUUID(), reason: reason.trim() };
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await reverse({ schoolId, entryId, reason: attempt.current.reason, idempotencyKey: attempt.current.key });
      setConfirmed(true);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The reversal wasn't confirmed. Check the applied reduction before trying again."));
    } finally { running.current = false; setBusy(false); }
  }

  return <WorkspaceDialog title="Reverse reduction" placement="right" wide onClose={onClose} closeDisabled={busy}>
    {!preview ? <p role="status">Checking reversal…</p> : !eligible || preview.invoiceBalanceChangeMinor === null ? <p role="status">This reduction cannot be reversed here.</p>
      : confirmed || preview.alreadyReversed ? <p role="status">Reduction reversed. The original record was kept.</p>
      : <form className="grid gap-3" onSubmit={submit}>
        <WorkspaceDetail title="Reversal impact" description="The original reduction and receipts stay on file." rows={[
          ["Amount added back to invoice", formatBillingMinor(preview.invoiceBalanceChangeMinor, preview.entry.currency)],
        ]} />
        <label className="grid gap-1 text-xs font-extrabold">Reason for reversal
          <textarea className={`${workspaceInputClass} min-h-20 py-2`} value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} disabled={busy} />
        </label>
        {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
        <button type="submit" className={workspacePrimaryClass} disabled={busy}>{busy ? "Reversing…" : "Confirm reversal"}</button>
      </form>}
  </WorkspaceDialog>;
}
