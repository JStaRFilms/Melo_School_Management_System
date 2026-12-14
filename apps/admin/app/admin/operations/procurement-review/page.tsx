"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { PageHeader, WorkspaceDetail, WorkspaceDialog, workspaceContentClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { formatNaira, OpsReviewActions, useOpsConfirmation } from "@/opsFinanceUi";
import { PurchaseDetails, PurchaseList, type Purchase } from "../../../_ops-finance/PurchaseList";

const finance = api.functions.opsFinance;

export default function ProcurementReviewPage() {
  const { workspaceAccess } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const personId = access?.membership?.personId;

  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Operations" title="Purchase review" description="Review purchases submitted by support staff." />
    {access && personId && <ReviewQueue key={`${access.authSessionId}:${access.branch.schoolId}:${personId}`}
      schoolId={access.branch.schoolId as Id<"schools">} branchName={access.branch.name} personId={personId} />}
  </div>;
}

function ReviewQueue({ schoolId, branchName, personId }: { schoolId: Id<"schools">; branchName: string; personId: string }) {
  const [selected, setSelected] = useState<Purchase | null>(null);
  return <>
    <p className="rounded-xl border border-ui-border bg-ui-surface p-3 text-sm"><strong>Branch:</strong> {branchName}</p>
    <PurchaseList schoolId={schoolId} review={{ personId, onSelect: setSelected }} />
    {selected && selected.loggedByPersonId !== personId && <ReviewPurchase schoolId={schoolId} purchase={selected} onClose={() => setSelected(null)} />}
  </>;
}

function ReviewPurchase({ schoolId, purchase, onClose }: { schoolId: Id<"schools">; purchase: Purchase; onClose: () => void }) {
  const convex = useConvex();
  const review = useMutation(finance.reviewOpsProcurement);
  const flow = useOpsConfirmation({
    preview: (args: Omit<Parameters<typeof review>[0], "idempotencyKey">) => convex.query(finance.previewReviewOpsProcurement, args),
    commit: review,
    block: impact => impact.canReview ? null : impact.isOwnLog ? "You logged this purchase. Another reviewer is needed." : "This purchase has already been reviewed.",
    onConfirm: ({ decision }) => { onClose(); appToast.success(decision === "approved" ? "Purchase approved" : "Purchase rejected"); },
  });
  const result = flow.review;
  return <WorkspaceDialog title={result ? "Confirm decision" : "Review purchase"} placement="right" onClose={onClose} closeDisabled={flow.busy}
    description="Approval does not send money.">
    <div className="space-y-3">
      <PurchaseDetails purchase={purchase} />
      <form hidden={Boolean(result)} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const decision = fields.get("decision");
        const reason = String(fields.get("reason")).trim();
        if (decision !== "approved" && decision !== "rejected") return;
        if (!reason) { flow.setError("Enter a reason for your decision."); return; }
        void flow.prepare({ schoolId, procurementLogId: purchase._id, decision, reason });
      }}>
        <fieldset disabled={flow.busy} className="space-y-3">
          <label className="grid gap-1 text-sm font-bold">Decision
            <select name="decision" className={workspaceInputClass} defaultValue="" required>
              <option value="" disabled>Choose an outcome</option>
              <option value="approved">Approve</option>
              <option value="rejected">Reject</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm font-bold">Reason
            <textarea name="reason" className={`${workspaceInputClass} py-2`} maxLength={500} rows={3} required />
          </label>
          <button type="submit" className={workspacePrimaryClass} disabled={flow.disabled}>{flow.busy ? "Checking purchase…" : "Review decision"}</button>
        </fieldset>
      </form>
      {result && <>
        <WorkspaceDetail title={result.impact.decision === "approved" ? "Approve purchase" : "Reject purchase"}
          rows={[["Total", formatNaira(result.impact.totalMinor)], ["Reason", result.args.reason]]} />
        <OpsReviewActions label={result.impact.decision === "approved" ? "Confirm approval" : "Confirm rejection"} {...flow} onEdit={flow.edit} onConfirm={() => void flow.confirm()} />
      </>}
      {flow.message && <p role="alert" className="text-sm text-ui-fg-muted">{flow.message}</p>}
    </div>
  </WorkspaceDialog>;
}
