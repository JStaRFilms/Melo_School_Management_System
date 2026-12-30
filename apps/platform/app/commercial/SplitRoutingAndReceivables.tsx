"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ChevronRight, Landmark, Settings2 } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { RecordTransferDialog, ReverseTransferDialog } from "./TransferDialogs";
import { formatNaira } from "./display";
import { PaymentSettings } from "./PaymentSettings";

const split = api.functions.academic.splitBilling;
type Statement = FunctionReturnType<typeof split.getSchoolReceivablesStatement>;
type DirectPayment = Statement["recentPayments"][number];
export type CommercialSchool = { schoolId: Id<"schools">; name: string; status?: "active" | "pending" | "suspended" };

function modeLabel(mode: "live" | "test") { return mode === "live" ? "Live" : "Test"; }
function routingLabel(mode: "mode_b_split" | "mode_a_direct") {
  return mode === "mode_b_split" ? "Melo splits online payments" : "School collects directly";
}

export function RecentSchoolBalances({ onSelectSchool }: { onSelectSchool: (school: CommercialSchool) => void }) {
  const summary = useQuery(split.getPlatformReceivablesSummary, { limit: 50 });
  return <WorkspacePanel compact title="Recent school balances" description="Active schools among the 50 newest school records. Period and payment mode vary by school.">
    {!summary ? <p className="p-4 text-sm text-ui-fg-muted" role="status">Loading recent school balances…</p> : !summary.rows.length ? <p className="p-4 text-sm text-ui-fg-muted">No active schools in this list. Use the school chooser to look up another school.</p> : <ul className="divide-y divide-ui-border border-t border-ui-border">
      {summary.rows.map(row => <li key={row.schoolId} className="relative grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-3 hover:bg-ui-surface-subtle sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:px-4">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <strong id={`balance-${row.schoolId}`} className="relative z-10 text-sm"><PlatformRedactable id={`${row.schoolId}:recent-balance`} kind="name" value={row.schoolName} /></strong>
            <span id={`period-${row.schoolId}`} className="block text-xs text-ui-fg-muted">{row.periodLabel} · {routingLabel(row.routingMode)}</span>
          </span>
          <span id={`mode-${row.schoolId}`} className="flex justify-end sm:justify-start"><StatusBadge label={modeLabel(row.activeMode)} tone={row.activeMode === "live" ? "info" : "neutral"} borderStyle={row.activeMode === "test" ? "dashed" : "solid"} /></span>
          <span className="col-span-2 flex min-w-0 items-center justify-between gap-2 sm:col-span-1 sm:text-right">
            <span id={`amount-${row.schoolId}`} className="min-w-0 [overflow-wrap:anywhere]"><span className="block text-xs text-ui-fg-muted">Balance owed to Melo</span><strong className="tabular-nums">{formatNaira(row.netBalanceOwedKobo)}</strong></span>
            <ChevronRight className="size-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />
          </span>
        <button type="button" aria-label="Open school balance" aria-describedby={`balance-${row.schoolId} period-${row.schoolId} mode-${row.schoolId} amount-${row.schoolId}`} className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg" onClick={() => onSelectSchool({ schoolId: row.schoolId, name: row.schoolName, status: "active" })} />
      </li>)}
    </ul>}
  </WorkspacePanel>;
}

export function SplitRoutingAndReceivables({ school }: { school: CommercialSchool }) {
  const { schoolId, name, status } = school;
  const statement = useQuery(split.getSchoolReceivablesStatement, { schoolId });
  const liveStatement = useQuery(split.getSchoolReceivablesStatement, statement?.activeMode === "test" ? { schoolId, providerMode: "live" } : "skip");
  const live = statement?.activeMode === "live" ? statement : liveStatement;
  const [dialog, setDialog] = useState<"settings" | "transfer" | { payment: DirectPayment; periodLabel: string }>();
  if (!statement) return <p role="status" className="text-sm text-ui-fg-muted">Loading the school balance…</p>;
  const balance = statement.balanceComplete ? statement.netBalanceOwedKobo : null;
  const { activeBillableStudents, excludedStudents, rosterTruncated, expectedSaasKobo } = statement;
  const { billingCadence, saasFeePerStudentKobo } = statement.routing;
  const periodUnit = billingCadence === "termly" ? "term" : "session";
  return <div className="grid min-w-0 gap-4">
    <section aria-label="Selected school balance" className="rounded-xl border border-ui-border bg-ui-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ui-fg-muted">Balance owed to Melo</p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums [overflow-wrap:anywhere]">{formatNaira(balance)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ui-fg-muted">
            <StatusBadge label={modeLabel(statement.activeMode)} tone={statement.activeMode === "live" ? "info" : "neutral"} borderStyle={statement.activeMode === "test" ? "dashed" : "solid"} />
            <span>{statement.period.periodLabel} · NGN</span>
          </div>
        </div>
        {status === "active" && <button className={workspaceControlClass} type="button" onClick={() => setDialog("settings")}><Settings2 className="size-4" aria-hidden="true" /> School settings</button>}
      </div>
      {statement.activeMode === "test" && <p className="mt-3 text-sm text-ui-fg-muted">This balance uses Test records. Bank transfer credits are recorded in Live.</p>}
      {!statement.balanceComplete && <p className="mt-3 rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">There is not enough information to calculate this period&apos;s balance.</p>}
    </section>
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <WorkspaceDetail title="How this balance was calculated" rows={[
        ["Subscription amount for this period", formatNaira(statement.balanceComplete ? statement.expectedSaasKobo : null)],
        ["Covered by parent payment splits", formatNaira(statement.autoCollectedSplitsKobo)],
        ...(statement.overcollectedCreditKobo > 0 ? [["Extra split credit", formatNaira(statement.overcollectedCreditKobo)] as [string, string]] : []),
        ["Paid directly to Melo", formatNaira(statement.directPaymentsPaidKobo)],
        ["Balance owed to Melo", formatNaira(balance)],
      ]}>
        <p className="mt-2 text-sm font-bold tabular-nums [overflow-wrap:anywhere]">
          {rosterTruncated ? "The full billable student count is unavailable." :
            `${activeBillableStudents.toLocaleString()} active billable ${activeBillableStudents === 1 ? "student" : "students"} × ${formatNaira(saasFeePerStudentKobo)} / ${periodUnit} = ${formatNaira(expectedSaasKobo)}`}
        </p>
        {!rosterTruncated && excludedStudents > 0 && <p className="mt-1 text-xs text-ui-fg-muted">{excludedStudents.toLocaleString()} {excludedStudents === 1 ? "student" : "students"} excluded from billing.</p>}
        {saasFeePerStudentKobo === 0 && <p className="mt-1 text-xs text-ui-fg-muted">This school has a ₦0 subscription rate for this {periodUnit}.</p>}
        {!rosterTruncated && activeBillableStudents === 0 && <p className="mt-1 text-xs text-ui-fg-muted">This school has no active billable students.</p>}
      </WorkspaceDetail>
      <WorkspaceDetail title="Payment activity" description={routingLabel(statement.routing.routingMode)} rows={[
        ["Melo convenience fees recorded", formatNaira(statement.convenienceMarginKobo)],
        ["Paystack fees vs estimate (where reported)", formatNaira(statement.paystackFeeVarianceKobo)],
        ["School payout evidence", "Not shown here"],
      ]}>
        <p className="mt-2 text-xs text-ui-fg-muted">Convenience fees do not reduce the balance owed. A posted payment or linked account does not prove that the school received a bank payout.</p>
      </WorkspaceDetail>
    </div>
    <WorkspacePanel compact title="Approximate total Melo revenue (period)" description="Expected subscription revenue plus recorded convenience fees. Excludes future convenience fees and differences in gateway charges.">
      <p className="px-3 pb-3 text-lg font-bold tabular-nums [overflow-wrap:anywhere] sm:px-4">{formatNaira(statement.balanceComplete ? expectedSaasKobo + statement.convenienceMarginKobo : null)}</p>
    </WorkspacePanel>
    <WorkspacePanel compact title="Live direct payments to Melo" description="Up to 25 matches from the latest 50 school payment records.">
      <div className="space-y-3 px-3 pb-3 sm:px-4">
        {status === "active" && <button type="button" className={workspacePrimaryClass} onClick={() => setDialog("transfer")}><Landmark className="size-4" aria-hidden="true" /> Record a bank transfer received</button>}
        {!live ? <p role="status" className="text-sm text-ui-fg-muted">Loading Live payment records…</p> : <>
          <p className="text-sm text-ui-fg-muted">{live.period.periodLabel} · Live · NGN</p>
          {live.recentPayments.length === 0 ? <p className="text-sm text-ui-fg-muted">No matching Live payments in the recent records.</p> : <ul className="divide-y divide-ui-border border-t border-ui-border">
            {live.recentPayments.map(payment => <li key={payment._id} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="text-sm font-bold">{payment.reference} · {formatNaira(payment.amountKobo)}</p>
                <p className="text-xs text-ui-fg-muted">{payment.provider === "bank_transfer" ? "Bank transfer" : "Paystack"}{!payment.billingPeriodKey && " · No period on record"}</p>
                {payment.status === "reversed" && payment.provider === "bank_transfer" && <p className="mt-1 text-xs text-ui-fg-muted">Credit reversed. Original transfer kept; no bank refund.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={payment.status === "paid" ? "Recorded" : payment.status === "reversed" ? "Reversed" : payment.status === "failed" ? "Failed" : "Pending"} tone={payment.status === "paid" ? "success" : payment.status === "failed" ? "error" : "neutral"} borderStyle={payment.status === "failed" ? "dotted" : payment.status === "pending" ? "dashed" : "solid"} />
                {payment.provider === "bank_transfer" && payment.status === "paid" && <button className={workspaceControlClass} type="button" onClick={() => setDialog({
                  payment,
                  periodLabel: !payment.billingPeriodKey ? "No period on record" : payment.billingPeriodKey === live.period.billingPeriodKey ? live.period.periodLabel : "Recorded period name unavailable",
                })}>Undo recorded credit</button>}
              </div>
            </li>)}
          </ul>}
        </>}
      </div>
    </WorkspacePanel>
    {dialog === "settings" && <PaymentSettings schoolId={schoolId} schoolName={name} onClose={() => setDialog(undefined)} />}
    {dialog === "transfer" && <RecordTransferDialog schoolId={schoolId} schoolName={name} fromTest={statement.activeMode === "test"} onClose={() => setDialog(undefined)} />}
    {dialog && typeof dialog === "object" && <ReverseTransferDialog schoolId={schoolId} schoolName={name} payment={dialog.payment} periodLabel={dialog.periodLabel} onClose={() => setDialog(undefined)} />}
  </div>;
}
