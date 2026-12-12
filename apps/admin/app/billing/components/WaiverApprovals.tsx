import { useRef, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { billingDate, type InvoiceRow } from "./BillingRecordDetails";

const approvals = api.functions.billingApprovals;
const pageSize = 20;

export function WaiverApprovals({ schoolId, invoices, onOpen }: {
  schoolId: Id<"schools">; invoices: Map<string, InvoiceRow>; onOpen: (id: Id<"approvalRequests">) => void;
}) {
  const { results, status, loadMore } = usePaginatedQuery(approvals.listReliefApprovals,
    { schoolId, pendingOnly: true, waiversOnly: true }, { initialNumItems: pageSize });
  return <WorkspaceDetail title="Waiver requests" description="Review requests before changing an invoice balance.">
    <div className="grid gap-2">
      {status === "LoadingFirstPage" && <p role="status" className="text-sm text-ui-fg-muted">Loading requests…</p>}
      {results.length === 0 && status === "Exhausted" && <p className="text-sm text-ui-fg-muted">No waivers waiting for approval.</p>}
      {results.length > 0 && <ul className="divide-y divide-ui-border">
        {results.map(request => {
          const target = request.targets[0];
          const row = target && invoices.get(target.invoiceId);
          return <li key={request._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 break-words text-sm">
              <p className="font-extrabold">{row ? `${row.invoice.invoiceNumber} · ${row.studentName}` : "Invoice waiver"}</p>
              <p className="text-xs text-ui-fg-muted">{row && target ? `${formatBillingMinor(target.amountMinor, row.invoice.currency)} · ` : ""}{billingDate(request.requestedAt, true)}</p>
            </div>
            <button type="button" className={workspaceControlClass} onClick={() => onOpen(request._id)}>Review waiver</button>
          </li>;
        })}
      </ul>}
      {(status === "CanLoadMore" || status === "LoadingMore") && <button type="button" className={`${workspaceControlClass} justify-self-start`}
        disabled={status === "LoadingMore"} onClick={() => loadMore(pageSize)}>{status === "LoadingMore" ? "Loading requests…" : "Load more requests"}</button>}
    </div>
  </WorkspaceDetail>;
}

export function WaiverDecision({ schoolId, requestId, onClose }: {
  schoolId: Id<"schools">; requestId: string; onClose: () => void;
}) {
  const data = useQuery(approvals.previewReliefDecision, { schoolId, approvalRequestId: requestId });
  const decide = useMutation(approvals.decideReliefApproval);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState<"approved" | "rejected">();
  const [error, setError] = useState("");
  const running = useRef(false);
  const keys = useRef<Partial<Record<"approved" | "rejected", string>>>({});
  const waiver = data?.approval.kind === "waiver" ? data : null;
  const row = waiver?.rows[0];
  const decision = confirmed ?? waiver?.approval.decision?.kind;

  async function submit(action: "approved" | "rejected") {
    if (!waiver?.canDecide || (action === "approved" && !waiver.canApprove) || running.current || decision) return;
    running.current = true;
    setBusy(true);
    setError("");
    const idempotencyKey = keys.current[action] ??= crypto.randomUUID();
    try {
      const result = await decide({ schoolId, approvalRequestId: waiver.approval._id, decision: action, idempotencyKey });
      setConfirmed(result.kind);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The decision wasn't confirmed. Check the request before trying again."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <WorkspaceDialog title="Review waiver" description={row?.invoiceNumber} placement="right" wide closeDisabled={busy} onClose={onClose}>
    <div className="grid gap-3">
      {data === undefined ? <p role="status">Loading request…</p> : !waiver || !row ? <p role="status">This waiver request is unavailable.</p> : <>
        <StatusBadge label={decision === "approved" ? "Approved" : decision === "rejected" ? "Rejected" : "Waiting for approval"}
          tone={decision === "approved" ? "success" : decision === "rejected" ? "neutral" : "warning"} borderStyle={decision ? "solid" : "dashed"} />
        <WorkspaceDetail title="Waiver request" rows={[
          ["Invoice", row.invoiceNumber], ["Waiver amount", formatBillingMinor(row.amountMinor, row.currency)],
          ["Reason", <span key="reason" className="break-words">{waiver.approval.reason}</span>],
          ["Current balance", formatBillingMinor(row.beforeMinor, row.currency)],
          ...(!decision && waiver.canApprove ? [["Amount due if approved", formatBillingMinor(row.afterMinor, row.currency)] as [string, string]] : []),
        ]} />
        {!decision && !waiver.canDecide && <p role="status" className="text-sm text-ui-fg-muted">Another staff member must review this request.</p>}
        {!decision && waiver.canDecide && !waiver.canApprove && <p role="status" className="text-sm text-status-warning-fg">The invoice changed after the request. Ask for a new request before approving a waiver.</p>}
        {error && !decision && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
        {!decision && waiver.canDecide && <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy || !waiver.canApprove} onClick={() => void submit("approved")}>Approve waiver</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => void submit("rejected")}>Reject request</button>
        </div>}
      </>}
    </div>
  </WorkspaceDialog>;
}
