import { useRef, useState, type FormEvent } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { readSponsorAllocationAttempt, sponsorAllocationStorageKey } from "../sponsor-allocation-recovery";
import { billingDate, type InvoiceRow } from "./BillingRecordDetails";
import { SponsorAllocation } from "./SponsorAllocation";
import { SponsorProfiles } from "./SponsorProfiles";

const credits = api.functions.billingCredits;
const money = (minor: number) => formatBillingMinor(minor, "NGN");
const pageSize = 20;

type SponsorCreditsProps = { schoolId: Id<"schools">; onOpen: (id: Id<"sponsorCredits">) => void; onDeposit?: () => void };

export function SponsorPaymentsWorkspace({ invoices, canSearchRoster, ...props }: SponsorCreditsProps & {
  invoices: InvoiceRow[]; canSearchRoster: boolean;
}) {
  const [view, setView] = useState<"deposits" | "profiles">("deposits");
  return <>
    <div role="group" aria-label="Sponsor payment views" className="flex flex-wrap gap-2">
      <button type="button" className={view === "deposits" ? workspacePrimaryClass : workspaceControlClass} aria-pressed={view === "deposits"} onClick={() => setView("deposits")}>Deposits</button>
      <button type="button" className={view === "profiles" ? workspacePrimaryClass : workspaceControlClass} aria-pressed={view === "profiles"} onClick={() => setView("profiles")}>Sponsor profiles</button>
    </div>
    {view === "deposits" ? <SponsorCredits {...props} /> : <SponsorProfiles schoolId={props.schoolId} invoices={invoices}
      canManage={Boolean(props.onDeposit)} canSearchRoster={canSearchRoster} />}
  </>;
}

function SponsorCredits({ schoolId, onOpen, onDeposit }: SponsorCreditsProps) {
  const { results, status, loadMore } = usePaginatedQuery(credits.listSponsorCredits, { schoolId }, { initialNumItems: pageSize });
  return <WorkspaceDetail title="Sponsor payments" description="Only credit applied to invoices counts toward student balances.">
    <div className="grid gap-3">
      {onDeposit && <button type="button" className={`${workspacePrimaryClass} justify-self-start`} onClick={onDeposit}>Record sponsor payment</button>}
      {status === "LoadingFirstPage" && <p role="status" className="text-sm text-ui-fg-muted">Loading deposits…</p>}
      {results.length === 0 && status === "Exhausted" && <p className="text-sm text-ui-fg-muted">No sponsor deposits recorded.</p>}
      <ul className="divide-y divide-ui-border">
        {results.map(credit => credit.receipt && <li key={credit._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
            <p className="font-extrabold">{credit.receipt.externalReference ?? "Sponsor deposit"}</p>
            <p className="text-xs text-ui-fg-muted">{billingDate(credit.receipt.recordedAt, true)} · {credit.reversed ? "Reversed" : `${money(credit.remainingMinor)} available`}</p>
          </div>
          <button type="button" className={workspaceControlClass} onClick={() => onOpen(credit._id)}>View deposit</button>
        </li>)}
      </ul>
      {(status === "CanLoadMore" || status === "LoadingMore") && <button type="button" className={`${workspaceControlClass} justify-self-start`}
        disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>Load more deposits</button>}
    </div>
  </WorkspaceDetail>;
}

export function SponsorCreditDetail({ schoolId, creditId, invoices, initialInvoiceId, allocationOperatorId, canReverse, justRecorded, onClose }: {
  schoolId: Id<"schools">; creditId: Id<"sponsorCredits">; invoices: InvoiceRow[]; initialInvoiceId?: string;
  allocationOperatorId?: string; canReverse: boolean; justRecorded: boolean; onClose: () => void;
}) {
  const credit = useQuery(credits.getSponsorCredit, { schoolId, credit: { id: creditId } });
  const history = usePaginatedQuery(credits.listSponsorAllocations, { schoolId, sponsorCreditId: creditId }, { initialNumItems: pageSize });
  const storageKey = allocationOperatorId ? sponsorAllocationStorageKey(allocationOperatorId, schoolId, creditId) : undefined;
  const [allocating, setAllocating] = useState(() => Boolean(storageKey && readSponsorAllocationAttempt(storageKey)));
  const [reversing, setReversing] = useState<{ id: Id<"ledgerEntries">; deposit: boolean }>();
  const [creditOutcome, setCreditOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const invoiceNumbers = new Map(invoices.map(row => [row.invoice._id, row.invoice.invoiceNumber]));
  return <WorkspaceDialog title="Sponsor deposit" description={credit?.receipt.externalReference} placement="right" wide onClose={onClose} closeDisabled={busy}>
    <div className="grid gap-3">
      {credit === undefined ? <p role="status">Loading deposit…</p> : !credit ? <p role="status">This deposit is unavailable.</p> : <>
        {(creditOutcome || justRecorded) && <p role="status" className="text-sm text-ui-fg-muted">{creditOutcome || "Deposit on file. Choose a student’s outstanding charges to apply the available credit."}</p>}
        <WorkspaceDetail title="Deposit details" rows={[
          ["Recorded", billingDate(credit.receipt.recordedAt, true)], ["Deposit amount", money(credit.receipt.amountMinor)],
          ["Available credit", money(credit.remainingMinor)], ["Sponsor and what the payment covers", credit.receipt.reason],
          ["Payment method", credit.receipt.sponsorPaymentMethod === "cash" ? "Cash" : credit.receipt.sponsorPaymentMethod === "bank_transfer" ? "Bank transfer" : "Not recorded"],
          ...(credit.receipt.evidenceAssetId ? [["Evidence", "School file attached"] as [string, string]] : []),
        ]}>{credit.reversed && <StatusBadge label="Reversed" />}</WorkspaceDetail>
        {reversing ? <SponsorReversal key={reversing.id} schoolId={schoolId} entryId={reversing.id} deposit={reversing.deposit}
          onBusy={setBusy} onCancel={() => setReversing(undefined)} onReversed={() => {
            setCreditOutcome(reversing.deposit ? "Deposit reversed. The original deposit record was kept." : "Allocation reversed. Credit was returned to the deposit and the original receipt was kept.");
            setReversing(undefined);
          }} /> : allocating && storageKey ? <SponsorAllocation schoolId={schoolId} creditId={creditId} storageKey={storageKey} invoices={invoices} initialInvoiceId={initialInvoiceId}
          remainingMinor={credit.remainingMinor} onBusy={setBusy} onCancel={() => setAllocating(false)} onPosted={() => {
            setCreditOutcome("Allocation posted. The original deposit remains on file."); setAllocating(false);
          }} /> : <>
          <div className="flex flex-wrap gap-2">
            {storageKey && credit.remainingMinor > 0 && !credit.reversed && <button type="button" className={workspacePrimaryClass} onClick={() => setAllocating(true)}>Allocate credit</button>}
            {canReverse && !credit.reversed && <button type="button" className={workspaceControlClass} onClick={() => setReversing({ id: credit.entryId, deposit: true })}>Review deposit reversal</button>}
          </div>
        </>}
        {!reversing && <WorkspaceDetail title="Allocation history">
          {history.status === "LoadingFirstPage" && <p role="status" className="text-sm text-ui-fg-muted">Loading allocations…</p>}
          {history.results.length === 0 && history.status === "Exhausted" && <p className="text-sm text-ui-fg-muted">No allocations recorded for this deposit.</p>}
          <ul className="divide-y divide-ui-border">
            {history.results.map(row => <li key={row.entryId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <p className="font-extrabold">{(row.invoiceId && invoiceNumbers.get(row.invoiceId)) || "Invoice"} · {money(row.amountMinor)}</p>
                {row.receiptNumber && <p className="text-xs text-ui-fg-muted">Receipt {row.receiptNumber}</p>}
                {row.reversed && <StatusBadge label="Reversed" />}
              </div>
              {canReverse && !allocating && !row.reversed && <button type="button" className={workspaceControlClass} onClick={() => setReversing({ id: row.entryId, deposit: false })}>Review allocation reversal</button>}
            </li>)}
          </ul>
          {(history.status === "CanLoadMore" || history.status === "LoadingMore") && <button type="button" className={workspaceControlClass}
            disabled={history.status === "LoadingMore"} onClick={() => history.loadMore(pageSize)}>Load more history</button>}
        </WorkspaceDetail>}
      </>}
    </div>
  </WorkspaceDialog>;
}

function SponsorReversal({ schoolId, entryId, deposit, onCancel, onReversed, onBusy }: {
  schoolId: Id<"schools">; entryId: Id<"ledgerEntries">; deposit: boolean;
  onCancel: () => void; onReversed: () => void; onBusy: (busy: boolean) => void;
}) {
  const preview = useQuery(credits.previewLedgerReversal, { schoolId, entryId });
  const reverse = useMutation(credits.reverseLedgerEntry);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const attempt = useRef<{ reason: string; key: string }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = reason.trim();
    if (!preview || preview.alreadyReversed || preview.blockedReason || !text || running.current) return;
    if (attempt.current?.reason !== text) attempt.current = { reason: text, key: crypto.randomUUID() };
    running.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await reverse({ schoolId, entryId, reason: text, idempotencyKey: attempt.current.key });
      onReversed();
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The reversal wasn't confirmed. Check this deposit before trying again."));
    } finally { running.current = false; setBusy(false); onBusy(false); }
  }

  const amountMinor = deposit && preview && "amountMinor" in preview.entry
    ? preview.entry.amountMinor : preview?.invoiceBalanceChangeMinor;
  return <form className="grid gap-3" onSubmit={submit}>
    <WorkspaceDetail title={deposit ? "Reverse deposit" : "Reverse allocation"}
      description={deposit ? "Remove the available credit without editing the original deposit." : "Return credit to the deposit and restore the invoice balance. The original receipt stays on file."}
      rows={amountMinor == null ? undefined : [[deposit ? "Credit to remove" : "Invoice balance increase", money(amountMinor)]]} />
    {!preview && <p role="status">Checking reversal…</p>}
    {preview?.alreadyReversed && <p role="status">This record has already been reversed.</p>}
    {(error || preview?.blockedReason) && <p role="alert" className="text-sm text-status-error-fg">{error || preview?.blockedReason}</p>}
    {preview && !preview.alreadyReversed && !preview.blockedReason && <label className="grid gap-1 text-xs font-extrabold">Reason for reversal
      <textarea className={`${workspaceInputClass} min-h-20 py-2`} value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} disabled={busy} />
    </label>}
    <div className="flex flex-wrap gap-2">
      {preview && !preview.alreadyReversed && !preview.blockedReason && <button type="submit" className={workspacePrimaryClass} disabled={busy}>{busy ? "Reversing…" : "Confirm reversal"}</button>}
      <button type="button" className={workspaceControlClass} disabled={busy} onClick={onCancel}>Back to deposit</button>
    </div>
  </form>;
}
