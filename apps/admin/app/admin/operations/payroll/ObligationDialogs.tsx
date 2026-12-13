"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, workspaceInputClass } from "@school/ui";
import { appToast } from "@school/shared/toast";
import { formatNaira, parseNaira, useOpsConfirmation } from "@/opsFinanceUi";
import { OperationReview, ReasonField, fieldClass, fieldText } from "../OperationReview";
import { PayeePicker, type PayeeChoice } from "./PayeePicker";

const payroll = api.functions.payroll;
export type Obligation = FunctionReturnType<typeof payroll.listObligations>["page"][number];
export const obligationActions = {
  approve: { title: "Approve and book", done: "Obligation approved and booked", note: "This records a staff expense. It does not pay the staff member." },
  reject: { title: "Reject obligation", done: "Obligation rejected", note: "No expense will be booked." },
  withdraw: { title: "Withdraw obligation", done: "Obligation withdrawn", note: "This removes the obligation from review. No expense has been booked." },
  reverse: { title: "Reverse obligation", done: "Obligation reversed", note: "This adds a reversing expense. The original booking stays in the record." },
};
export type ObligationAction = keyof typeof obligationActions;

export function ObligationDetails({ name, record }: { name: string; record: Pick<Doc<"payrollObligations">,
  "payeeKind" | "periodStartDay" | "periodEndDay" | "amountMinor" | "reason" | "teacherAbsenceDays" | "decision" | "reversal"> }) {
  return <WorkspaceDetail title={name} rows={[
    ["Pay type", record.payeeKind === "bus_driver" ? "Bus driver" : "Staff"],
    ["Period", `${record.periodStartDay} to ${record.periodEndDay}`], ["Obligation amount", formatNaira(record.amountMinor)],
    ["Reason for submission", record.reason],
    ...(record.teacherAbsenceDays ? [["Recorded absences", `${record.teacherAbsenceDays.join(", ") || "None recorded"}. This is not verified attendance and does not change the amount.`] satisfies [string, string]] : []),
    ...(record.decision ? [["Review reason", record.decision.reason] satisfies [string, string]] : []),
    ...(record.reversal ? [["Reversal reason", record.reversal.reason] satisfies [string, string]] : []),
  ]} />;
}

export function SubmitObligation({ schoolId, monthKey, onClose }: { schoolId: Id<"schools">; monthKey: string; onClose: () => void }) {
  const convex = useConvex();
  const [payee, setPayee] = useState<PayeeChoice | null>(null);
  const flow = useOpsConfirmation({
    preview: (args: FunctionArgs<typeof payroll.previewSubmitObligation>) => convex.query(payroll.previewSubmitObligation, args),
    commit: useMutation(payroll.submitObligation),
    block: impact => impact.conflicts.length ? "This staff member already has an obligation that overlaps these dates." : null,
    onConfirm: () => { onClose(); appToast.success("Obligation submitted for review"); },
  });
  const [year, month] = monthKey.split("-").map(Number);
  const first = `${monthKey}-01`;
  const last = `${monthKey}-${new Date(Date.UTC(year < 100 ? year + 400 : year, month, 0)).getUTCDate()}`;
  return <OperationReview title="Submit obligation" description="A separate reviewer must approve it before a staff expense is booked. No money moves."
    flow={flow} onClose={onClose} onPrepare={fields => {
      const periodStartDay = fieldText(fields, "start"), periodEndDay = fieldText(fields, "end"), reason = fieldText(fields, "reason");
      const amountMinor = parseNaira(fieldText(fields, "amount"));
      if (!payee) { flow.setError("Choose a staff member."); return; }
      if (periodStartDay < first || periodEndDay > last || periodEndDay < periodStartDay) { flow.setError("Choose a pay period within the selected month."); return; }
      if (!amountMinor || !reason) { flow.setError("Enter a reason and an amount above ₦0, with up to two decimal places."); return; }
      void flow.prepare({ schoolId, payeeUserId: payee.userId, payeeKind: payee.kind, periodStartDay, periodEndDay, amountMinor, currency: "NGN", reason });
    }} review={flow.review && payee && <ObligationDetails name={payee.name} record={flow.review.impact.fields} />}>
    <PayeePicker schoolId={schoolId} selected={payee} onSelect={setPayee} />
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={fieldClass}>Period start<input type="date" name="start" defaultValue={first} min={first} max={last} className={workspaceInputClass} required /></label>
      <label className={fieldClass}>Period end<input type="date" name="end" defaultValue={last} min={first} max={last} className={workspaceInputClass} required /></label>
    </div>
    <label className={fieldClass}>Obligation amount (₦)<input name="amount" inputMode="decimal" className={workspaceInputClass} required /></label>
    <ReasonField />
  </OperationReview>;
}

type Target = FunctionArgs<typeof payroll.previewWithdrawObligation>;

export function ChangeObligation({ record, action, onClose }: { record: Obligation; action: ObligationAction; onClose: () => void }) {
  const convex = useConvex();
  const review = useMutation(payroll.reviewObligation);
  const withdraw = useMutation(payroll.withdrawObligation);
  const reverse = useMutation(payroll.reverseObligation);
  const { title, done, note } = obligationActions[action];
  const flow = useOpsConfirmation({
    preview: async ({ reason, ...target }: Target & { reason: string }) => {
      switch (action) {
        case "withdraw": return { obligation: await convex.query(payroll.previewWithdrawObligation, target), expenseChangeMinor: 0 };
        case "reverse": return convex.query(payroll.previewReverseObligation, { ...target, reason });
        default: return convex.query(payroll.previewReviewObligation, { ...target, reason, decision: action });
      }
    },
    commit: ({ reason, ...target }) => {
      switch (action) {
        case "withdraw": return withdraw(target);
        case "reverse": return reverse({ ...target, reason });
        default: return review({ ...target, reason, decision: action });
      }
    },
    onConfirm: () => { onClose(); appToast.success(done); },
  });
  const checked = flow.review;
  const payeeName = record.payeeName ?? "Staff name unavailable";
  return <OperationReview title={title} description={note} flow={flow} onClose={onClose} onPrepare={fields => {
    const reason = fieldText(fields, "reason");
    if (action !== "withdraw" && !reason) { flow.setError("Enter a reason for this change."); return; }
    void flow.prepare({ schoolId: record.schoolId, obligationId: record._id, expectedVersion: record.version, reason });
  }} review={checked && <>
    <ObligationDetails name={payeeName} record={checked.impact.obligation} />
    <WorkspaceDetail title="What changes" rows={[["Change to staff expenses", formatNaira(checked.impact.expenseChangeMinor)],
      ...(checked.args.reason ? [["Reason for this change", checked.args.reason] satisfies [string, string]] : [])]} />
  </>}>
    <ObligationDetails name={payeeName} record={record} />
    {action !== "withdraw" && <ReasonField />}
  </OperationReview>;
}
