"use client";

import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatNaira, parseNaira, OpsReviewActions, useOpsConfirmation } from "@/opsFinanceUi";

const finance = api.functions.opsFinance;
type Expense = FunctionReturnType<typeof finance.listOperatingExpenseEntries>["page"][number];
type Scope = { schoolId: Id<"schools">; monthKey: string };

export const expenseCategories = { staff: "Staff", facilities: "Facilities", other: "Other" } as const;

export function ExpenseDialog({ scope, entry, onClose }: { scope: Scope; entry?: Expense; onClose: () => void }) {
  return entry ? <VoidExpense scope={scope} entry={entry} onClose={onClose} /> : <RecordExpense scope={scope} onClose={onClose} />;
}

function RecordExpense({ scope, onClose }: { scope: Scope; onClose: () => void }) {
  const convex = useConvex();
  const record = useMutation(finance.recordOperatingExpense);
  const flow = useOpsConfirmation({
    preview: (args: Omit<Parameters<typeof record>[0], "idempotencyKey">) =>
      convex.query(finance.previewRecordOperatingExpense, args),
    commit: record,
    onConfirm: () => { onClose(); appToast.success("Expense recorded"); },
  });
  const result = flow.review;
  return <WorkspaceDialog title={result ? "Review expense" : "Add operating expense"} placement="right" onClose={onClose} closeDisabled={flow.busy}>
    <form hidden={Boolean(result)} onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const description = String(fields.get("description")).trim();
      const supplier = String(fields.get("supplier")).trim();
      const category = fields.get("category");
      const amountMinor = parseNaira(String(fields.get("amount")).trim());
      if (!description || amountMinor === null || amountMinor === 0) {
        flow.setError("Enter a description and an amount above ₦0, with up to two decimal places.");
        return;
      }
      if (category !== "staff" && category !== "facilities" && category !== "other") return;
      void flow.prepare({ ...scope, description, category, amountMinor, currency: "NGN", ...(supplier ? { supplier } : {}) });
    }}>
      <fieldset disabled={flow.busy} className="space-y-3">
        <p className="text-sm text-ui-fg-muted">Month: {scope.monthKey}</p>
        <label className="grid gap-1 text-sm font-bold">Category
          <select name="category" className={workspaceInputClass} defaultValue="facilities">
            {Object.entries(expenseCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-bold">Description
          <input name="description" className={workspaceInputClass} maxLength={500} required />
        </label>
        <label className="grid gap-1 text-sm font-bold">Supplier (optional)
          <input name="supplier" className={workspaceInputClass} maxLength={160} />
        </label>
        <label className="grid gap-1 text-sm font-bold">Amount (₦)
          <input name="amount" className={workspaceInputClass} inputMode="decimal" required />
        </label>
        <button type="submit" className={workspacePrimaryClass} disabled={flow.disabled}>{flow.busy ? "Checking expense…" : "Review expense"}</button>
      </fieldset>
    </form>
    {result && <div className="space-y-3">
      <WorkspaceDetail title={result.args.description} rows={[
        ["Month", result.impact.monthKey], ["Category", expenseCategories[result.impact.category]],
        ...(result.args.supplier ? [["Supplier", result.args.supplier] satisfies [string, string]] : []),
        ["Increase in monthly costs", formatNaira(result.impact.changeMinor)],
      ]} />
      <OpsReviewActions label="Record expense" {...flow} onEdit={flow.edit} onConfirm={() => void flow.confirm()} />
    </div>}
    {flow.message && <p role="alert" className="mt-3 text-sm text-ui-fg-muted">{flow.message}</p>}
  </WorkspaceDialog>;
}

function VoidExpense({ scope, entry, onClose }: { scope: Scope; entry: Expense; onClose: () => void }) {
  const convex = useConvex();
  const voidExpense = useMutation(finance.voidOperatingExpense);
  const flow = useOpsConfirmation({
    preview: (args: Omit<Parameters<typeof voidExpense>[0], "idempotencyKey">) => convex.query(finance.previewVoidOperatingExpense, args),
    commit: voidExpense,
    block: impact => impact.voidEntryId ? "This expense has already been voided." : null,
    onConfirm: () => { onClose(); appToast.success("Expense voided"); },
  });
  const result = flow.review;
  return <WorkspaceDialog title={result ? "Review void" : "Void expense"} placement="right" onClose={onClose} closeDisabled={flow.busy}
    description="Voiding adds a reversing entry. The original expense stays in the record.">
    <div className="space-y-3">
      <WorkspaceDetail title={entry.description} rows={[
        ["Month", entry.monthKey], ["Original amount", formatNaira(entry.amountMinor)],
        ...(result ? [
          ["Change to monthly costs", formatNaira(result.impact.changeMinor)] satisfies [string, string],
          ["Reason", result.args.reason] satisfies [string, string],
        ] : []),
      ]} />
      <form hidden={Boolean(result)} onSubmit={event => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason")).trim();
        if (!reason) { flow.setError("Enter a reason for voiding this expense."); return; }
        void flow.prepare({ schoolId: scope.schoolId, entryId: entry._id, reason });
      }}>
        <fieldset disabled={flow.busy} className="space-y-3">
          <label className="grid gap-1 text-sm font-bold">Reason for voiding
            <textarea name="reason" className={`${workspaceInputClass} py-2`} rows={3} maxLength={500} required />
          </label>
          <button type="submit" className={workspacePrimaryClass} disabled={flow.disabled}>{flow.busy ? "Checking expense…" : "Review void"}</button>
        </fieldset>
      </form>
      {result && <OpsReviewActions label="Confirm void" {...flow} onEdit={flow.edit} onConfirm={() => void flow.confirm()} />}
      {flow.message && <p role="alert" className="text-sm text-ui-fg-muted">{flow.message}</p>}
    </div>
  </WorkspaceDialog>;
}
