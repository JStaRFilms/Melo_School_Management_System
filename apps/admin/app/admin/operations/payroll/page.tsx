"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PageHeader, StatusBadge, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow,
  workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { formatNaira } from "@/opsFinanceUi";
import { ListState, fieldClass } from "../OperationReview";
import { ChangeObligation, ObligationDetails, SubmitObligation, obligationActions, type Obligation, type ObligationAction } from "./ObligationDialogs";
import { RecurringPayroll } from "./RecurringPayroll";

const monthFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Africa/Lagos" });

export default function PayrollPage() {
  const { workspaceAccess } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Operations" title="Payroll obligations"
      description="Track obligations and draft pay runs only. Melo does not send bank payouts or disburse money." />
    {access && <PayrollWorkspace key={`${access.authSessionId}:${access.branch.schoolId}`} schoolId={access.branch.schoolId as Id<"schools">}
      schoolName={access.branch.name} personId={access.membership?.personId}
      manage={access.effectiveCapabilities.includes("finance.payroll.manage")} approve={access.effectiveCapabilities.includes("finance.payroll.approve")} />}
  </div>;
}

type Permissions = { manage: boolean; approve: boolean; personId?: string };

function PayrollWorkspace({ schoolId, schoolName, ...permissions }: Permissions & { schoolId: Id<"schools">; schoolName: string }) {
  const [recurring, setRecurring] = useState(false);
  const [month, setMonth] = useState(() => {
    const parts = monthFormat.formatToParts(new Date());
    return `${parts.find(part => part.type === "year")?.value}-${parts.find(part => part.type === "month")?.value}`;
  });
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Payroll view" className="flex flex-wrap gap-2">
        <button type="button" className={recurring ? workspaceControlClass : workspacePrimaryClass} aria-pressed={!recurring}
          onClick={() => setRecurring(false)}>Obligations</button>
        <button type="button" className={recurring ? workspacePrimaryClass : workspaceControlClass} aria-pressed={recurring}
          onClick={() => setRecurring(true)}>Schedules & drafts</button>
      </div>
      <p className="text-sm font-bold text-ui-fg-muted">{schoolName} · Private payroll register</p>
    </div>
    {recurring ? <RecurringPayroll schoolId={schoolId} canManage={permissions.manage} /> : <>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-ui-border bg-ui-surface p-3">
        <label className={fieldClass}>Payroll month<input type="month" className={workspaceInputClass} defaultValue={month}
          onChange={event => { if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value); }}
          onBlur={event => { event.target.value = month; }} /></label>
      </div>
      <Obligations key={month} schoolId={schoolId} monthKey={month} {...permissions} />
    </>}
  </>;
}

const pending = (row: Obligation) => !row.decision && row.cancelledAt === undefined;

function ObligationStatus({ row }: { row: Obligation }) {
  if (row.cancelledAt !== undefined) return <StatusBadge label="Withdrawn" borderStyle="dotted" />;
  if (row.reversal) return <StatusBadge label="Reversed" borderStyle="dotted" />;
  if (row.decision?.kind === "reject") return <StatusBadge label="Rejected" tone="error" borderStyle="dotted" />;
  if (row.decision?.kind === "approve") return <StatusBadge label="Approved and booked" tone="success" />;
  return <StatusBadge label="Pending approval" tone="warning" borderStyle="dashed" />;
}

function Obligations({ schoolId, monthKey, ...permissions }: Permissions & { schoolId: Id<"schools">; monthKey: string }) {
  const list = usePaginatedQuery(api.functions.payroll.listObligations, { schoolId, monthKey }, { initialNumItems: 20 });
  const [selection, setSelection] = useState<Id<"payrollObligations"> | "new" | null>(null);
  const row = list.results.find(record => record._id === selection);
  const close = () => setSelection(null);
  return <>
    <WorkspacePanel compact title="Monthly register" description="Approval books a staff expense. It does not pay anyone."
      action={permissions.manage && <button type="button" className={workspacePrimaryClass} onClick={() => setSelection("new")}>Submit obligation</button>}>
      <ul>{list.results.map(record => <WorkspaceQueueRow key={record._id} title={record.payeeName ?? "Staff name unavailable"}
        detail={`${record.periodStartDay} to ${record.periodEndDay} · ${formatNaira(record.amountMinor)}`}
        status={<ObligationStatus row={record} />}
        action={<button type="button" className={workspaceControlClass} onClick={() => setSelection(record._id)}
          aria-label={`View obligation for ${record.payeeName ?? "staff member"}`}>View</button>} />)}</ul>
      <ListState {...list} empty={!list.results.length} label="obligations for this month" />
    </WorkspacePanel>
    {selection === "new" && permissions.manage && <SubmitObligation schoolId={schoolId} monthKey={monthKey} onClose={close} />}
    {row && <ObligationInspector key={row._id} row={row} onClose={close} {...permissions} />}
  </>;
}

function ObligationInspector({ row, onClose, personId, manage, approve }: Permissions & { row: Obligation; onClose: () => void }) {
  const own = row.submittedByPersonId === personId;
  const [edit, setEdit] = useState<{ action: ObligationAction; record: Obligation } | null>(null);
  if (edit) return <ChangeObligation action={edit.action} record={edit.record} onClose={() => setEdit(null)} />;
  const actions: ObligationAction[] = [];
  if (pending(row)) {
    if (manage && own) actions.push("withdraw");
    if (approve && personId && !own) actions.push("approve", "reject");
  } else if (approve && row.decision?.kind === "approve" && row.decision.expenseEntryId && !row.reversal) actions.push("reverse");
  return <WorkspaceDialog title="Payroll obligation" placement="right" onClose={onClose}>
    <div className="space-y-3">
      <ObligationStatus row={row} />
      <ObligationDetails name={row.payeeName ?? "Staff name unavailable"} record={row} />
      {own && pending(row) && <p className="text-sm text-ui-fg-muted">A different reviewer must approve or reject your submission.</p>}
      {actions.length > 0 && <div className="flex flex-wrap gap-2">{actions.map(action => <button key={action} type="button"
        className={action === "approve" ? workspacePrimaryClass : workspaceControlClass}
        onClick={() => setEdit({ action, record: row })}>{obligationActions[action].title}</button>)}</div>}
    </div>
  </WorkspaceDialog>;
}
