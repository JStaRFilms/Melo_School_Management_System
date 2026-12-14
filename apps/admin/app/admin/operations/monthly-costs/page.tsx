"use client";

import { useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatDateGBDay } from "@school/shared/format";
import {
  MetricCard, PageHeader, StatusBadge, WorkspaceDetail, WorkspacePanel, WorkspacePriority, WorkspaceQueueRow,
  workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass,
} from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { formatNaira } from "@/opsFinanceUi";
import { ExpenseDialog, expenseCategories } from "./ExpenseDialog";

const finance = api.functions.opsFinance;
type Expense = FunctionReturnType<typeof finance.listOperatingExpenseEntries>["page"][number];
const categories = ["staff", "facilities", "other"] as const;
const monthFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Africa/Lagos" });

export default function MonthlyOperatingCostsPage() {
  const { workspaceAccess } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Operations" title="Monthly operating costs"
      description="See what it costs to run the school and how much that comes to per active student." />
    {access && <MonthlyCosts key={`${access.authSessionId}:${access.branch.schoolId}`}
      schoolId={access.branch.schoolId as Id<"schools">} branchName={access.branch.name}
      canManage={access.effectiveCapabilities.includes("finance.operating_expenses.manage")} />}
  </div>;
}

function MonthlyCosts({ schoolId, branchName, canManage }: {
  schoolId: Id<"schools">;
  branchName: string;
  canManage: boolean;
}) {
  const [month, setMonth] = useState(() => {
    const parts = monthFormat.formatToParts(new Date());
    return `${parts.find(part => part.type === "year")?.value}-${parts.find(part => part.type === "month")?.value}`;
  });
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-ui-border bg-ui-surface p-3">
      <label className="grid gap-1 text-sm font-bold">
        Month
        <input type="month" min="0001-01" max="9999-12" placeholder="YYYY-MM" className={workspaceInputClass} defaultValue={month}
          onChange={event => { if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value); }}
          onBlur={event => { event.target.value = month; }} />
      </label>
      <p className="text-sm font-bold text-ui-fg-muted">{branchName}</p>
    </div>
    <MonthlyEntries key={month} schoolId={schoolId} monthKey={month} canManage={canManage} />
  </>;
}

function MonthlyEntries({ schoolId, monthKey, canManage }: {
  schoolId: Id<"schools">;
  monthKey: string;
  canManage: boolean;
}) {
  const scope = { schoolId, monthKey };
  const summary = useQuery(finance.getUnitEconomicsSummary, scope);
  const { results, status, loadMore } = usePaginatedQuery(finance.listOperatingExpenseEntries, scope, { initialNumItems: 20 });
  const [dialog, setDialog] = useState<"record" | Expense | null>(null);
  const entries = results.filter(entry => entry.source !== "payroll");
  const noExpenses = status === "Exhausted" && results.length === 0;
  const costPerStudent = summary?.costPerStudentMinor;
  const active = summary?.activeStudentCount.toLocaleString("en-NG") ?? "";

  return <>
    {summary ? <>
      <div className="grid gap-2 sm:grid-cols-[1.3fr_1fr_1fr]">
        <WorkspacePriority compact label="Cost per student / month" title={noExpenses || costPerStudent == null ? "—" : formatNaira(costPerStudent)}
          description={noExpenses ? "No expenses recorded" : !summary.activeStudentCount ? "No active students" : `${formatNaira(summary.totalMinor)} ÷ ${active} active students`} />
        <MetricCard compact label="Total operating costs" value={formatNaira(summary.totalMinor)} />
        <MetricCard compact label="Active students" value={active} hint="Currently enrolled" />
      </div>
      <div><StatusBadge label={summary.includesPayroll ? "Payroll included" : "Payroll excluded"} tone={summary.includesPayroll ? "neutral" : "warning"} /></div>
    </> : <p role="status" className="text-sm text-ui-fg-muted">Loading monthly costs…</p>}

    <div className="grid min-w-0 items-start gap-3 min-[960px]:grid-cols-[3fr_2fr]">
      <WorkspacePanel compact title="Operating expenses" description="Non-payroll entries"
        action={canManage && <button type="button" aria-haspopup="dialog" className={workspacePrimaryClass} onClick={() => setDialog("record")}>Add expense</button>}>
        {status === "LoadingFirstPage" ? <p role="status" className="p-3 text-sm text-ui-fg-muted">Loading expenses…</p>
          : entries.length ? <ul>
            {entries.map(entry => {
              const voided = Boolean(entry.voidEntryId);
              const reversal = entry.status === "voided";
              return <WorkspaceQueueRow key={entry._id} title={entry.description}
                detail={[expenseCategories[entry.category], entry.supplier, formatDateGBDay(entry.recordedAt)].filter(Boolean).join(" · ")}
                status={<span className="grid justify-items-end gap-1 text-xs font-bold tabular-nums">
                  {formatNaira(entry.amountMinor)}
                  {(voided || reversal) && <StatusBadge label={reversal ? "Void entry" : "Voided"} />}
                </span>}
                action={canManage && !voided && !reversal && <button type="button" className={workspaceControlClass}
                  aria-haspopup="dialog" aria-label={`Void ${entry.description}`} onClick={() => setDialog(entry)}>Void</button>} />;
            })}
          </ul> : <p className="p-3 text-sm text-ui-fg-muted">{noExpenses ? "No expenses recorded for this month." : status === "Exhausted" ? "No non-payroll expenses recorded for this month." : "No non-payroll expenses in the entries loaded so far."}</p>}
        {(status === "CanLoadMore" || status === "LoadingMore") && <div className="border-t border-ui-border p-3">
          <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(20)}>Load more expenses</button>
        </div>}
      </WorkspacePanel>
      {summary && <WorkspaceDetail title="Cost breakdown"
        description={summary.includesPayroll ? "Staff includes payroll. Individual payroll entries are not shown here." : "Payroll is not included in these totals."}
        rows={categories.map(category => [
          expenseCategories[category], formatNaira(summary.totalsMinor[category]),
        ])} />}
    </div>
    {dialog && canManage && <ExpenseDialog scope={scope} entry={dialog === "record" ? undefined : dialog} onClose={() => setDialog(null)} />}
  </>;
}
