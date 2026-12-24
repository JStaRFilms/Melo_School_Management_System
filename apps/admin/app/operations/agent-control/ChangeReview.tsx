import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { actionError, changeSets, ChangeStatus, Notice, ReasonField, scopeLabels, ScoreImpact, scoreLabels, Time, type ChangeSet, type Scope } from "./shared";

type ReviewProps = { scope: Scope; row: ChangeSet; onClose: () => void; onSaved: (message: string) => void };
type Detail = FunctionReturnType<typeof changeSets.getChangeSetDetail>;

export function ChangeReview({ scope, row, onClose, onSaved, onUndo }: ReviewProps & { onUndo: () => void }) {
  const [asOf] = useState(Date.now);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<string[]>();
  const target = { ...scope, changeSetId: row.changeSetId };
  const detail = useQuery(changeSets.getChangeSetDetail, { ...target, asOf });
  const pending = (detail?.status ?? row.status) === "pending_approval";
  const approval = useQuery(changeSets.previewApproveChangeSet, pending && !rejecting ? { ...target, asOf } : "skip");
  const rejection = useQuery(changeSets.previewRejectChangeSet, rejecting ? target : "skip");
  const approve = useMutation(changeSets.approveChangeSet);
  const reject = useMutation(changeSets.rejectChangeSet);
  const financeHandoff = row.requiresFinanceHandoff;
  const stale = Boolean(detail?.stale || approval?.stale || blocked);
  const staleReasons = [...new Set([...(detail?.staleReasons ?? []), ...(approval?.staleReasons ?? []), ...(blocked ?? [])])];
  const canApprove = pending && !stale && detail?.canApprove === true && approval?.canApprove === true;

  async function decide(kind: "approve" | "reject") {
    if (busy || (kind === "approve" ? !canApprove : !rejection?.canReject)) return;
    setBusy(true);
    setError("");
    try {
      const args = { ...target, reason: reason.trim() || undefined, idempotencyKey: crypto.randomUUID() };
      if (kind === "reject") {
        await reject(args);
        onSaved("Change set rejected. No changes were applied.");
        return;
      }
      const result = await approve(args);
      if (!result.ok) {
        setBlocked(result.staleReasons);
        return;
      }
      onSaved(result.linkedApprovalRequestId ? "Sent to Finance for approval. This action did not change the balance." : "Change set applied.");
    } catch (error) {
      setError(actionError(error, "Melo couldn’t confirm your decision. Check the change set before trying again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog placement="right" wide scrollBody title={rejecting ? "Reject this change set?" : pending
    ? financeHandoff ? "Review financial change" : "Review change set" : "Change set details"} onClose={onClose} closeDisabled={busy}>
    <div className="space-y-4">
      <ChangeHeading row={detail ?? row} />
      {rejecting ? <>
        <p className="text-sm">No changes will be applied. Your decision is recorded in Activity.</p>
        {!rejection ? <p role="status">Checking whether you can reject this change set…</p> : !rejection.canReject && <Notice>This change set has already been decided.</Notice>}
        <ReasonField value={reason} onChange={setReason} disabled={busy} />
      </> : !detail ? <p role="status">Loading change set details…</p> : <>
        <WorkspacePanel title={pending ? "Proposed changes" : "Changes in this batch"} compact>
          <ol className="divide-y divide-ui-border px-3 pb-2 sm:px-4">
            {detail.operations.map((operation, index) => <OperationRow key={index} operation={operation}
              message={detail.perOperation.find(item => item.operationIndex === index)?.message} />)}
          </ol>
        </WorkspacePanel>
        <ScoreImpact warnings={detail.impactSummary.scoreImpactWarnings} />
        {financeHandoff && <Notice>
          <strong>Always requires human approval</strong>
          <p>{pending ? "No balance has changed. Approving sends this to Finance relief approvals."
            : detail.linkedApprovalRequestId ? "This request was sent to Finance for a separate decision. Sending it did not change the balance." : "No balance changed from this request."}</p>
        </Notice>}
        {pending && <>
          {stale ? <Notice warning alert><strong>The preview needs an update</strong>
            <p>Melo hasn’t applied these changes.</p>
            <ul className="list-inside list-disc">{staleReasons.map(message => <li key={message}>{message}</li>)}</ul>
          </Notice> : !approval ? <p role="status">Checking the preview…</p> : !canApprove && staleReasons.length > 0 && <Notice>{staleReasons.join(" ")}</Notice>}
          <p className="text-xs text-ui-fg-muted">Submitted preview: <Time value={detail.previewedAt} />. Melo rechecks the records before applying changes.</p>
          <ReasonField value={reason} onChange={setReason} disabled={busy} />
        </>}
      </>}
      {error && <Notice warning alert>{error}</Notice>}
      {busy && <p role="status" className="text-sm">Saving your decision…</p>}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        {rejecting ? <>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setError(""); setRejecting(false); }}>Back to review</button>
          <button type="button" className={workspacePrimaryClass} disabled={busy || !rejection?.canReject} onClick={() => void decide("reject")}>Reject change set</button>
        </> : pending ? <>
          <button type="button" className={workspaceControlClass} disabled={busy || !detail?.canReject} onClick={() => { setError(""); setRejecting(true); }}>Reject</button>
          <button type="button" className={workspacePrimaryClass} disabled={busy || !canApprove} onClick={() => void decide("approve")}>{financeHandoff ? "Send to Finance" : "Approve & apply"}</button>
        </> : detail?.status === "applied" && row.hasRollbackSnapshot && <button type="button" className={workspaceControlClass} onClick={onUndo}>Undo batch</button>}
      </footer>
    </div>
  </WorkspaceDialog>;
}

const operationLabels = {
  deactivate_class_subject: "Deactivate a class subject",
  reactivate_class_subject: "Reactivate a class subject",
  assign_subject_teacher: "Assign a subject teacher",
  upsert_staff_subject_assignment: "Update a staff subject assignment",
  assign_class_form_teacher: "Assign a class form teacher",
  propose_invoice_reduction: "Request a bill reduction",
  create_subject: "Create a subject",
  create_class: "Create a class",
  create_class_subject_offering: "Add a subject to a class",
  create_fee_plan_draft: "Save a draft fee plan",
  create_student_record: "Enroll a student",
};
const reductionAmount = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function OperationRow({ operation, message }: { operation: Detail["operations"][number]; message?: string | null }) {
  const handling = operation.kind === "deactivate_class_subject" ? operation.scoreHandling : undefined;
  const refs = [
    "classId" in operation && ["Class", operation.classId],
    "subjectId" in operation && ["Subject", operation.subjectId],
    "teacherId" in operation && ["Teacher", operation.teacherId],
    "targetSubjectId" in operation && ["Destination subject", operation.targetSubjectId],
    "invoiceId" in operation && ["Bill", operation.invoiceId],
  ];
  return <li className="space-y-2 py-2 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-bold">{operationLabels[operation.kind]}</p>
      {handling && <StatusBadge label={scoreLabels[handling]} tone={handling === "move_scores" ? "warning" : handling === "keep_scores" ? "success" : "neutral"}
        borderStyle={handling === "move_scores" ? "dashed" : handling === "skip" ? "dotted" : "solid"} />}
      {operation.kind === "create_fee_plan_draft" && <StatusBadge label="Draft only" tone="info" borderStyle="dotted" />}
    </div>
    {operation.kind === "create_subject" && <p className="break-words">{operation.name} ({operation.code})</p>}
    {operation.kind === "create_class" && <p className="break-words">{operation.name} · {operation.level}
      {operation.capacity !== undefined && ` · ${operation.capacity} ${operation.capacity === 1 ? "seat" : "seats"} for the reviewed session`}</p>}
    {operation.kind === "create_class_subject_offering" && <p className="break-words">{operation.subjectName ?? "Subject unavailable"} · {operation.className ?? "Class unavailable"}</p>}
    {operation.kind === "create_student_record" && <p className="break-words">{operation.name} · {operation.admissionNumber} · {operation.className ?? "Class unavailable"}
      {operation.householdName && ` · ${operation.householdName}`}</p>}
    {operation.kind === "create_fee_plan_draft" && <>
      <p>The plan stays inactive. This change won’t create bills or charge families.</p>
      {"lineItems" in operation ? <>
        <p className="break-words font-semibold">{operation.name}</p>
        <ul className="space-y-1 text-ui-fg-muted">{operation.lineItems.map((item, index) => <li key={index} className="break-words">
          {item.label}{item.isOptional && " (optional)"}: {operation.currency.toUpperCase()} {reductionAmount.format(item.amountMinor / 100)}
        </li>)}</ul>
      </> : <p className="text-ui-fg-muted">You don’t have permission to view the fee plan details.</p>}
    </>}
    {handling && <p>{{ keep_scores: "Existing scores stay with the original subject.", move_scores: "Existing scores move to the destination subject.", skip: "The subject and its scores are left as they are." }[handling]}</p>}
    {operation.kind === "propose_invoice_reduction" && ("amountMinor" in operation ? <>
      <p>Reduction in the bill’s currency: {reductionAmount.format(operation.amountMinor / 100)}</p>
      <p className="break-words">{operation.reason}</p>
    </> : <p className="text-ui-fg-muted">You don’t have permission to view the bill details.</p>)}
    {message && <p className="text-ui-fg-muted">{message}</p>}
    {refs.some(Boolean) && <details className="text-xs text-ui-fg-muted">
      <summary className="cursor-pointer py-1 font-semibold">Record references</summary>
      <dl className="space-y-1">{refs.map(ref => ref && <div key={ref[0]}>
        <dt>{ref[0]}</dt><dd className="break-all font-mono">{ref[1]}</dd>
      </div>)}</dl>
    </details>}
  </li>;
}

function ChangeHeading({ row }: { row: Omit<ChangeSet, "hasRollbackSnapshot"> }) {
  return <div className="space-y-1">
    <p className="break-words text-xs font-semibold text-ui-fg-muted">{row.credentialLabel} · {scopeLabels[row.domain]} · {row.code}</p>
    <h3 className="break-words text-lg font-extrabold">{row.title}</h3>
    <ChangeStatus row={row} />
  </div>;
}

export function UndoReview({ scope, row, onClose, onSaved }: ReviewProps) {
  const [asOf] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<string>();
  const target = { ...scope, changeSetId: row.changeSetId };
  const preview = useQuery(changeSets.previewUndoChangeSet, { ...target, asOf });
  const undo = useMutation(changeSets.undoChangeSet);
  const blockedReason = blocked ?? preview?.undoBlockedReason;
  const canUndo = preview?.canUndo === true && blocked === undefined;

  async function confirm() {
    if (!canUndo || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await undo({ ...target, idempotencyKey: crypto.randomUUID() });
      if (result.ok) onSaved("Batch undone.");
      else setBlocked(result.undoBlockedReason);
    } catch (error) {
      setError(actionError(error, "Melo couldn’t confirm the undo. Check the change set before trying again."));
    } finally { setBusy(false); }
  }

  return <WorkspaceDialog placement="right" wide scrollBody title={preview?.canUndo === false || blocked ? "Undo blocked" : "Undo batch?"} onClose={onClose} closeDisabled={busy}>
    <div className="space-y-4">
      <ChangeHeading row={row} />
      {!preview ? <p role="status">Checking whether this batch can be undone…</p> : canUndo
        ? <Notice>Undo restores changed records and removes unused records created by the batch. Melo checks again before making changes.</Notice>
        : <Notice warning alert>{blockedReason ?? "This batch can’t be undone."}</Notice>}
      {error && <Notice warning alert>{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>Back to change sets</button>
        <button type="button" className={workspacePrimaryClass} disabled={!canUndo || busy} onClick={() => void confirm()}>{busy ? "Undoing…" : "Confirm undo"}</button>
      </div>
    </div>
  </WorkspaceDialog>;
}
