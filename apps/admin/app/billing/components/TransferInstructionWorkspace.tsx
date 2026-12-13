import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { TransferInstructionRequest, TransferInstructionSummary } from "./TransferInstructionRequest";

const transfer = api.functions.billingTransferInstructions;
const dateTime = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
type ProposalId = Id<"transferInstructionProposals">;
type Decision = "approved" | "rejected";

export function TransferInstructionWorkspace({ schoolId, branchName, onClose }: {
  schoolId: Id<"schools">; branchName: string; onClose: () => void;
}) {
  const [view, setView] = useState<"queue" | "request" | ProposalId>("queue");
  const [recorded, setRecorded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const queue = usePaginatedQuery(transfer.listTransferInstructionProposals,
    view === "queue" ? { schoolId, recorded } : "skip", { initialNumItems: 20 });

  return <WorkspaceDialog title={view === "queue" ? "Issued invoice transfer details" : view === "request" ? "Add missing transfer details" : "Review transfer instruction request"}
    placement="right" wide closeDisabled={busy} onClose={onClose}>
    {view !== "queue" && <button type="button" className={`${workspaceControlClass} mb-4`} disabled={busy}
      onClick={() => setView("queue")}>Back to requests</button>}
    {view === "queue" ? <div className="space-y-4">
      <p className="text-sm text-ui-fg-muted">Add missing bank details to issued invoices in {branchName}. Another authorized approver must confirm before families see the details.</p>
      <button type="button" className={workspacePrimaryClass} onClick={() => setView("request")}>New request</button>
      <label className="block text-sm font-semibold">Requests
        <select className={`${workspaceInputClass} mt-1`} value={recorded ? "recorded" : "pending"} onChange={event => setRecorded(event.target.value === "recorded")}>
          <option value="pending">Open and expired requests</option><option value="recorded">Recorded decisions</option>
        </select>
      </label>
      {queue.status === "LoadingFirstPage" && <p role="status">Loading requests…</p>}
      {queue.status === "Exhausted" && !queue.results.length && <p>{recorded ? "No decisions recorded." : "No open or expired requests."}</p>}
      <ul className="divide-y divide-ui-border">
        {queue.results.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div>
            <p className="font-extrabold">{row.count} {row.count === 1 ? "invoice" : "invoices"} · {row.destination.bankName} {row.destination.maskedAccountNumber}</p>
            <p className="text-ui-fg-muted">Requested {dateTime.format(row.requestedAt)} WAT</p>
            {row.decision ? <StatusBadge label={row.decision.kind === "approved" ? "Approved" : "Rejected"}
              tone={row.decision.kind === "approved" ? "success" : "error"} /> : now >= row.expiresAt ? <StatusBadge label="Expired" />
              : <StatusBadge tone="warning" borderStyle="dashed" label={row.isRequester ? "Awaiting another authorized approver" : "Awaiting approval"} />}
          </div>
          <button type="button" className={workspaceControlClass} onClick={() => setView(row.id)}>Review request</button>
        </li>)}
      </ul>
      {(queue.status === "CanLoadMore" || queue.status === "LoadingMore") && <button type="button" className={workspaceControlClass}
        disabled={queue.status === "LoadingMore"} onClick={() => queue.loadMore(20)}>{queue.status === "LoadingMore" ? "Loading more requests…" : "Load more requests"}</button>}
    </div> : view === "request" ? <TransferInstructionRequest schoolId={schoolId} branchName={branchName} busy={busy} setBusy={setBusy}
      onRequested={setView} /> : <TransferInstructionDecision key={view} schoolId={schoolId} branchName={branchName}
      proposalId={view} now={now} busy={busy} setBusy={setBusy} />}
  </WorkspaceDialog>;
}

function TransferInstructionDecision({ schoolId, branchName, proposalId, now, busy, setBusy }: {
  schoolId: Id<"schools">; branchName: string; proposalId: ProposalId; now: number; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const proposal = useQuery(transfer.previewApproveTransferInstructionProposal, { schoolId, proposalId });
  const decide = useMutation(transfer.decideTransferInstructionProposal);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState<{ decision: Decision; idempotencyKey: string }>();
  const [result, setResult] = useState<Awaited<ReturnType<typeof decide>>>();
  const [error, setError] = useState("");
  if (proposal === undefined) return <p role="status">Loading the request…</p>;
  if (!proposal) return <p>This request is not available in this branch.</p>;

  const decision = result ?? proposal.decision;
  const expired = now >= proposal.expiresAt;
  async function submit(kind: Decision) {
    if (!proposal || busy || proposal.isRequester || expired || decision || (kind === "approved" && !proposal.matchesReview) ||
        (kind === "rejected" && !reason.trim())) return;
    const submission = attempt ?? { decision: kind, idempotencyKey: crypto.randomUUID() };
    if (submission.decision !== kind) return;
    setAttempt(submission);
    setBusy(true);
    setError("");
    try {
      setResult(await decide({ schoolId, proposalId, reviewedVersion: proposal.reviewedVersion, ...submission,
        reason: kind === "rejected" ? reason : undefined }));
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The decision wasn't confirmed. Check it before trying again."));
    } finally { setBusy(false); }
  }

  return <div className="grid gap-4">
    {decision ? <div role="status" className="space-y-2">
      <StatusBadge label={decision.kind === "approved" ? "Approved" : "Rejected"} tone={decision.kind === "approved" ? "success" : "error"} />
      <p>{decision.kind === "approved" ? `Transfer details saved on ${decision.updatedCount} ${decision.updatedCount === 1 ? "invoice" : "invoices"}.` : "No transfer details were added."}</p>
      {decision.reason && <p>Reason for rejection: {decision.reason}</p>}
    </div> : expired ? <p role="status">This request expired. Start a fresh review. No transfer details were added by this request.</p>
      : proposal.isRequester ? <p role="status">Awaiting another authorized approver. Sending this request did not change any invoice.</p>
        : null}
    <WorkspaceDetail title="Request scope" rows={[["School and branch", branchName], ["Term", proposal.termLabel ?? "Unavailable"], ["Currency", proposal.currency],
      ["Selection", proposal.selection === "all" ? "All matching invoices" : "Choose invoices"], ["Requested by", proposal.requestedBy ?? "Former staff member"],
      ["Requested at", `${dateTime.format(proposal.requestedAt)} WAT`], ["Review valid until", `${dateTime.format(proposal.expiresAt)} WAT`], ["Reason", proposal.reason]]} />
    <TransferInstructionSummary {...proposal} />
    {!decision && !expired && !proposal.matchesReview && <p role="status">The invoices, bank account or requester’s access changed. This request cannot be approved. Start a fresh review.</p>}
    {!decision && !expired && !proposal.isRequester && <div className="grid gap-3">
      {rejecting ? <label className="grid gap-1 text-sm font-semibold">Reason for rejection
        <textarea className={`${workspaceInputClass} min-h-20 py-2`} value={reason} maxLength={500} required disabled={Boolean(attempt)}
          onChange={event => setReason(event.target.value)} />
      </label> : <p className="text-sm text-ui-fg-muted">Check the masked account and exact invoice list before approving.</p>}
      <div className="flex flex-wrap gap-2">
        {rejecting ? <>
          <button type="button" className={workspacePrimaryClass} disabled={busy || !reason.trim()} onClick={() => void submit("rejected")}>
            {busy ? "Recording…" : attempt ? "Check rejection" : "Confirm rejection"}</button>
          <button type="button" className={workspaceControlClass} disabled={busy || Boolean(attempt)} onClick={() => setRejecting(false)}>Cancel rejection</button>
        </> : <>
          <button type="button" className={workspacePrimaryClass} disabled={busy || !proposal.matchesReview} onClick={() => void submit("approved")}>
            {busy ? "Recording…" : attempt ? "Check approval" : "Approve exact invoices"}</button>
          <button type="button" className={workspaceControlClass} disabled={busy || Boolean(attempt)} onClick={() => setRejecting(true)}>Reject request</button>
        </>}
      </div>
    </div>}
    {error && !decision && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
  </div>;
}
