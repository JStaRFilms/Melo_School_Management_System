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
    { schoolId, pendingOnly: true }, { initialNumItems: pageSize });
  return <WorkspaceDetail title="Reduction requests" description="Review requests before changing an invoice balance.">
    <div className="grid gap-2">
      {status === "LoadingFirstPage" && <p role="status" className="text-sm text-ui-fg-muted">Loading requests…</p>}
      {results.length === 0 && status === "Exhausted" && <p className="text-sm text-ui-fg-muted">No reductions waiting for approval.</p>}
      {results.length > 0 && <ul className="divide-y divide-ui-border">
        {results.map(request => {
          const target = request.targets[0];
          const row = target && invoices.get(target.invoiceId);
          const kind = request.kind === "waiver" ? "Waiver" : request.reduction?.input.calculation.mode === "sibling" ? "Sibling discount" : "Student discount";
          return <li key={request._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 break-words text-sm">
              <p className="font-extrabold">{row ? `${row.invoice.invoiceNumber} · ${row.studentName}` : kind}</p>
              <p className="text-xs text-ui-fg-muted">{row && target ? `${formatBillingMinor(target.amountMinor, row.invoice.currency)} · ` : ""}{billingDate(request.requestedAt, true)}</p>
            </div>
            <button type="button" className={workspaceControlClass} onClick={() => onOpen(request._id)}>Review {kind.toLowerCase()}</button>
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
  const row = data?.rows[0];
  const decision = confirmed ?? data?.approval.decision?.kind;
  const kind = data?.approval.kind !== "discount" ? "waiver" : data.approval.reduction?.input.calculation.mode === "sibling" ? "sibling discount" : "student discount";

  async function submit(action: "approved" | "rejected") {
    if (!data?.canDecide || (action === "approved" && !data.canApprove) || running.current || decision) return;
    running.current = true;
    setBusy(true);
    setError("");
    const idempotencyKey = keys.current[action] ??= crypto.randomUUID();
    try {
      const result = await decide({ schoolId, approvalRequestId: data.approval._id, decision: action, idempotencyKey });
      setConfirmed(result.kind);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The decision wasn't confirmed. Check the request before trying again."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <WorkspaceDialog title={`Review ${kind}`} description={row?.invoiceNumber} placement="right" wide closeDisabled={busy} onClose={onClose}>
    <div className="grid gap-3">
      {data === undefined ? <p role="status">Loading request…</p> : !data ? <p role="status">This reduction request is unavailable.</p> : <>
        <StatusBadge label={decision === "approved" ? "Approved" : decision === "rejected" ? "Rejected" : "Waiting for approval"}
          tone={decision === "approved" ? "success" : decision === "rejected" ? "neutral" : "warning"} borderStyle={decision ? "solid" : "dashed"} />
        <WorkspaceDetail title="Reduction request" rows={[
          ["Reason", data.approval.reason],
          ...(row ? [["Total reduction", formatBillingMinor(data.rows.reduce((sum, item) => sum + item.amountMinor, 0), row.currency)]] as [string, string][] : []),
          ...data.rows.map<[string, string]>(item => [item.invoiceNumber, data.canApprove
            ? `${formatBillingMinor(item.beforeMinor, item.currency)} due · ${formatBillingMinor(item.amountMinor, item.currency)} reduction · ${formatBillingMinor(item.afterMinor, item.currency)} left`
            : `${formatBillingMinor(item.beforeMinor, item.currency)} due now`]),
          ...(row && data.baseMinor !== undefined ? [["Eligible school fees at review", formatBillingMinor(data.baseMinor, row.currency)] as [string, string]] : []),
          ...(data.rateBps !== undefined ? [["Rate", `${data.rateBps / 100}%`] as [string, string]] : []),
          ...(data.policyRevision !== undefined ? [["Rule version", String(data.policyRevision)] as [string, string]] : []),
        ]} />
        {!decision && !data.canDecide && <p role="status" className="text-sm text-ui-fg-muted">Another staff member must review this request.</p>}
        {!decision && data.canDecide && !data.canApprove && <p role="status" className="text-sm text-status-warning-fg">The invoice changed or the reviewed rule no longer applies. Ask for a new request before approving.</p>}
        {error && !decision && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
        {!decision && data.canDecide && <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy || !data.canApprove} onClick={() => void submit("approved")}>Approve {kind}</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => void submit("rejected")}>Reject request</button>
        </div>}
      </>}
    </div>
  </WorkspaceDialog>;
}
