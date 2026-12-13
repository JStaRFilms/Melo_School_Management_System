"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow,
  workspaceControlClass, workspaceInputClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import { formatNaira, useOpsConfirmation } from "@/opsFinanceUi";
import { ListState, OperationReview, fieldClass, fieldText } from "../OperationReview";
import { cadenceLabel, type GroupPayee, type PayGroup } from "./RecurringSetupDialogs";

const drafts = api.functions.recurringPayrollDrafts;
type Draft = FunctionReturnType<typeof drafts.getDraft>;
type DraftLine = Doc<"recurringPayrollDrafts">["lines"][number] & { name?: string | null };
const reasons: Record<DraftLine["reviewReasons"][number], string> = {
  pay_starts_mid_period: "Pay starts during the period",
  rate_changes_mid_period: "Rate changes during the period",
  pay_ends_mid_period: "Pay ends during the period",
  staff_record_inactive: "Staff record is inactive",
  staff_service_partial: "Staff service covers only part of the period",
  staff_outside_period: "No recorded service in this period",
};

function DraftDetails({ draft, excludedNames }: {
  draft: Pick<Doc<"recurringPayrollDrafts">, "periodStartDay" | "periodEndDay" | "crossMonth" | "excludedPayeeIds"> & { lines: DraftLine[] };
  excludedNames?: string[];
}) {
  return <div className="space-y-3">
    <WorkspaceDetail title={`${draft.periodStartDay} to ${draft.periodEndDay}`}
      description={draft.crossMonth ? "This period spans two months and stays in draft. Review it as one period." : "Draft only. Saving does not submit an obligation or book an expense."}
      rows={[["Staff included", draft.lines.length], ["Excluded: no active rate in this period", draft.excludedPayeeIds.length],
        ...(excludedNames?.length ? [["Excluded staff", excludedNames.join(", ")] satisfies [string, string]] : [])]} />
    <WorkspacePanel compact title="Draft amounts" description="Melo leaves amounts blank when review is needed. It does not prorate pay.">
      <ul>{draft.lines.map(line => <WorkspaceQueueRow key={line.payeeId} title={line.name ?? "Staff name unavailable"}
        detail={[
          ...(line.reviewReasons.length ? line.reviewReasons.map(reason => reasons[reason]) : []),
          ...(line.rateAtStart ? [`Rate in effect from ${line.rateAtStart.effectiveDay}`] : []),
          ...(!line.servicePeriods.length && !line.reviewReasons.includes("staff_outside_period") ? ["Service dates unknown"] : []),
        ].join(" · ")}
        status={line.amountMinor === null ? <StatusBadge label="Needs review" tone="warning" borderStyle="dashed" /> : <span className="text-sm font-bold">{formatNaira(line.amountMinor)}</span>}
        action={null} />)}</ul>
      {!draft.lines.length && <p className="p-3 text-sm text-ui-fg-muted">No selected staff have a pay rate in this period.</p>}
    </WorkspacePanel>
  </div>;
}

export function CreateDraft({ group, payees, onClose }: { group: PayGroup; payees: {
  results: GroupPayee[]; status: Parameters<typeof ListState>[0]["status"]; loadMore: (count: number) => void;
}; onClose: () => void }) {
  const convex = useConvex();
  const create = useMutation(drafts.createDraft);
  const [picked, setPicked] = useState<Set<Id<"recurringPayrollPayees">>>(new Set());
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof drafts.previewCreateDraft>) => convex.query(drafts.previewCreateDraft, args),
    commit: (args, impact) => create({ ...args, reviewToken: impact.reviewToken, confirmed: true }),
    block: impact => !impact.fields.lines.length ? "Choose staff with an active rate in this period before saving." : null,
    onConfirm: () => { onClose(); appToast.success("Draft saved"); },
  });
  const checked = flow.review?.impact.fields;
  const names = new Map(payees.results.map(payee => [payee._id, payee.name]));
  return <OperationReview title="Save draft" flow={flow} onClose={onClose} description={group.name}
    onPrepare={fields => {
      if (!picked.size) { flow.setError("Choose at least one staff member."); return; }
      void flow.prepare({ schoolId: group.schoolId, scheduleId: group._id, expectedVersion: group.version,
        periodStartDay: fieldText(fields, "start"), payeeIds: [...picked] });
    }} review={checked && <DraftDetails draft={{ ...checked, lines: checked.lines.map(line => ({ ...line, name: names.get(line.payeeId) })) }}
      excludedNames={checked.excludedPayeeIds.map(id => names.get(id) ?? "Staff name unavailable")} />}>
    <label className={fieldClass}>Period start<input type="date" name="start" className={workspaceInputClass} min={group.anchorDay} required /></label>
    <p className="text-sm text-ui-fg-muted">{cadenceLabel[group.cadence]} schedule starting {group.anchorDay}. Choose a start date on this schedule.</p>
    <fieldset className="space-y-2">
      <legend className="text-sm font-bold">Staff in this draft ({picked.size} of 100 allowed)</legend>
      <ul>{payees.results.map(payee => <li key={payee._id}>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={picked.has(payee._id)}
          disabled={picked.size >= 100 && !picked.has(payee._id)} onChange={event => {
            const include = event.target.checked;
            setPicked(current => { const next = new Set(current); if (include) next.add(payee._id); else next.delete(payee._id); return next; });
          }} />{payee.name ?? "Staff name unavailable"} · {payee.payeeKind === "bus_driver" ? "Bus driver" : "Staff"}</label>
      </li>)}</ul>
      <ListState {...payees} empty={!payees.results.length} label="payees" />
    </fieldset>
  </OperationReview>;
}

export function DraftInspector({ group, draftId, canManage, onClose }: {
  group: PayGroup; draftId: Id<"recurringPayrollDrafts">; canManage: boolean; onClose: () => void;
}) {
  const draft = useQuery(drafts.getDraft, { schoolId: group.schoolId, draftId });
  const [discard, setDiscard] = useState<Draft | null>(null);
  if (discard) return <DiscardDraft draft={discard} onClose={() => setDiscard(null)} />;
  return <WorkspaceDialog title="Draft pay run" description={group.name} onClose={onClose} placement="right">
    {draft === undefined ? <p role="status" className="text-sm text-ui-fg-muted">Loading draft…</p> : <div className="space-y-3">
      <StatusBadge label={draft.discarded ? "Discarded" : "Draft"} borderStyle={draft.discarded ? "dotted" : "dashed"} />
      <DraftDetails draft={draft} />
      {canManage && !draft.discarded && <button type="button" className={workspaceControlClass} onClick={() => setDiscard(draft)}>Discard draft</button>}
    </div>}
  </WorkspaceDialog>;
}

function DiscardDraft({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const convex = useConvex();
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof drafts.previewDiscardDraft>) => convex.query(drafts.previewDiscardDraft, args),
    commit: useMutation(drafts.discardDraft),
    onConfirm: () => { onClose(); appToast.success("Draft discarded"); },
  });
  const checked = flow.review?.impact;
  return <OperationReview title="Discard draft" flow={flow} onClose={onClose}
    description="The original draft stays in the record. You can prepare a new draft for this period."
    onPrepare={() => void flow.prepare({ schoolId: draft.schoolId, draftId: draft._id, expectedVersion: draft.version })}
    review={checked && <WorkspaceDetail title="Draft to discard" rows={[["Period", `${checked.periodStartDay} to ${checked.periodEndDay}`], ["Staff included", checked.lines.length]]} />}>
    <p className="text-sm font-bold">{draft.periodStartDay} to {draft.periodEndDay}</p>
  </OperationReview>;
}
