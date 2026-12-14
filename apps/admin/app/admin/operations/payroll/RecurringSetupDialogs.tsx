"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspaceInputClass,
  workspacePrimaryClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import { formatNaira, parseNaira, useOpsConfirmation } from "@/opsFinanceUi";
import { OperationReview, ReasonField, fieldClass, fieldText } from "../OperationReview";
import { PayeePicker, type PayeeChoice } from "./PayeePicker";

const setup = api.functions.recurringPayrollSetup;
export type PayGroup = Doc<"recurringPayrollSchedules">;
export type GroupPayee = FunctionReturnType<typeof setup.listPayees>["page"][number];
export const cadenceLabel = { monthly: "Calendar month", every_28_days: "Every 28 days" } as const;
const payChange = (change: Doc<"recurringPayrollRates">["change"]) => change.kind === "end" ? "Rate ends" : `${formatNaira(change.amountMinor)} per period`;

export function CreateSchedule({ schoolId, onClose }: { schoolId: Id<"schools">; onClose: () => void }) {
  const convex = useConvex();
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof setup.previewCreateSchedule>) => convex.query(setup.previewCreateSchedule, args),
    commit: useMutation(setup.createSchedule),
    onConfirm: () => { onClose(); appToast.success("Pay group created"); },
  });
  const checked = flow.review?.impact;
  return <OperationReview title="Create pay group" flow={flow} onClose={onClose}
    description="A schedule sets the dates you can use to prepare drafts. It does not create drafts automatically."
    onPrepare={fields => {
      const name = fieldText(fields, "name"), anchorDay = fieldText(fields, "start");
      const cadence = fields.get("cadence") === "every_28_days" ? "every_28_days" : "monthly";
      if (!name || !anchorDay || (cadence === "monthly" && !anchorDay.endsWith("-01"))) {
        flow.setError("Enter a group name and first period start. Monthly groups start on the first day of a month."); return;
      }
      void flow.prepare({ schoolId, name, cadence, anchorDay });
    }} review={checked && <WorkspaceDetail title={checked.schedule.name} rows={[["Repeats", cadenceLabel[checked.schedule.cadence]],
      ["First period", `${checked.firstPeriod.periodStartDay} to ${checked.firstPeriod.periodEndDay}`]]} />}>
    <label className={fieldClass}>Pay group name<input name="name" className={workspaceInputClass} maxLength={100} required /></label>
    <label className={fieldClass}>Schedule<select name="cadence" className={workspaceInputClass}>
      {Object.entries(cadenceLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label className={fieldClass}>First period start<input name="start" type="date" className={workspaceInputClass} required /></label>
  </OperationReview>;
}

export function PauseSchedule({ group, onClose }: { group: PayGroup; onClose: () => void }) {
  const convex = useConvex();
  const paused = !group.paused;
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof setup.previewSetSchedulePaused>) => convex.query(setup.previewSetSchedulePaused, args),
    commit: useMutation(setup.setSchedulePaused),
    onConfirm: () => { onClose(); appToast.success(paused ? "Pay group paused" : "Pay group resumed"); },
  });
  return <OperationReview title={paused ? "Pause pay group" : "Resume pay group"} flow={flow} onClose={onClose}
    description={paused ? "No new drafts can be prepared while paused. Existing drafts and pay history stay unchanged." : "You can prepare new drafts for this group after resuming it."}
    onPrepare={() => void flow.prepare({ schoolId: group.schoolId, scheduleId: group._id, expectedVersion: group.version, paused })}
    review={flow.review && <WorkspaceDetail title={flow.review.impact.schedule.name} rows={[["New status", flow.review.impact.nextPaused ? "Paused" : "Active"]]} />}>
    <p className="text-sm font-bold">{group.name}</p>
  </OperationReview>;
}

export function PayHistory({ group, payee, onClose, canManage }: { group: PayGroup; payee: GroupPayee; onClose: () => void; canManage: boolean }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [edit, setEdit] = useState<GroupPayee | null>(null);
  const data = useQuery(setup.listPayHistory, { schoolId: group.schoolId, scheduleId: group._id, payeeUserId: payee.payeeUserId,
    paginationOpts: { cursor, numItems: 20 } });
  if (edit) return <RateEditor group={group} payee={edit} onClose={() => setEdit(null)} />;
  return <WorkspaceDialog title="Pay history" description={payee.name ?? "Staff name unavailable"} placement="right" onClose={onClose}>
    <WorkspacePanel compact title="Agreed amounts" action={canManage && data && <button type="button" className={workspacePrimaryClass}
      onClick={() => setEdit({ ...data.payee, name: payee.name })}>Record pay change</button>}>
      {data === undefined ? <p role="status" className="p-3 text-sm text-ui-fg-muted">Loading pay history…</p> : <>
        <ul>{data.history.page.map(rate => <WorkspaceQueueRow key={rate._id} title={`${rate.effectiveDay} · ${payChange(rate.change)}`}
          detail={rate.reason} status={null} action={null} />)}</ul>
        {!data.history.page.length && <p className="p-3 text-sm text-ui-fg-muted">No pay records on this page.</p>}
        <div className="flex gap-2 p-3">
          {cursor && <button type="button" className={workspaceControlClass} onClick={() => setCursor(null)}>Newest records</button>}
          {!data.history.isDone && <button type="button" className={workspaceControlClass} onClick={() => setCursor(data.history.continueCursor)}>Older records</button>}
        </div>
      </>}
    </WorkspacePanel>
  </WorkspaceDialog>;
}

export function RateEditor({ group, payee, onClose }: { group: PayGroup; payee?: GroupPayee; onClose: () => void }) {
  const convex = useConvex();
  const [selected, setSelected] = useState<PayeeChoice | null>(payee ? { userId: payee.payeeUserId,
    name: payee.name ?? "Staff name unavailable", kind: payee.payeeKind } : null);
  const [end, setEnd] = useState(false);
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof setup.previewRecordRateChange>) => convex.query(setup.previewRecordRateChange, args),
    commit: useMutation(setup.recordRateChange),
    onConfirm: () => { onClose(); appToast.success("Pay record saved"); },
  });
  const checked = flow.review?.impact;
  return <OperationReview title={payee ? "Record pay change" : "Add payee rate"} flow={flow} onClose={onClose}
    description="The new record applies from its effective date. It does not change earlier records or saved drafts."
    onPrepare={fields => {
      const effectiveDay = fieldText(fields, "date"), reason = fieldText(fields, "reason");
      const amountMinor = parseNaira(fieldText(fields, "amount"));
      if (!selected || !effectiveDay || !reason || (!end && !amountMinor)) {
        flow.setError("Choose a staff member and enter an effective date, reason and positive amount where needed."); return;
      }
      const change = end ? { kind: "end" as const } : { kind: "rate" as const, amountMinor: amountMinor ?? 0 };
      void flow.prepare({ schoolId: group.schoolId, scheduleId: group._id, payeeUserId: selected.userId, payeeKind: selected.kind,
        expectedVersion: payee?.version ?? 0, effectiveDay, reason, change });
    }} review={checked && selected && <WorkspaceDetail title={selected.name} rows={[["Pay group", group.name],
      ["Effective date", checked.rateFields.effectiveDay], ["Change", payChange(checked.rateFields.change)],
      ...(checked.previous ? [["Previous record", `${checked.previous.effectiveDay} · ${payChange(checked.previous.change)}`] satisfies [string, string]] : []),
      ["Reason", checked.rateFields.reason]]} />}>
    {payee ? <p className="text-sm font-bold">{selected?.name} · {group.name}</p>
      : <PayeePicker schoolId={group.schoolId} selected={selected} onSelect={setSelected} />}
    {payee && <label className={fieldClass}>Change<select className={workspaceInputClass} value={end ? "end" : "rate"}
      onChange={event => setEnd(event.target.value === "end")}><option value="rate">New rate</option><option value="end">End rate</option></select></label>}
    <label className={fieldClass}>Effective date<input name="date" type="date" className={workspaceInputClass} required /></label>
    {!end && <label className={fieldClass}>Agreed amount per period (₦)<input name="amount" inputMode="decimal" className={workspaceInputClass} required /></label>}
    <ReasonField />
  </OperationReview>;
}
