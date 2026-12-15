"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ChevronRight, Info } from "lucide-react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatBillingMinor } from "../utils";
import { PageHeader, StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspaceRecordCell, WorkspaceRecordList, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useAdminFeatures } from "@/AdminWorkspaceFrame";
import { billingTime } from "../components/BillingRecordDetails";


type Settlement = FunctionReturnType<typeof api.functions.academic.commercial.getSettlementLedger>[number];
const statusLabel = { pending_clearing: "Pending clearing", settled: "Settled in ledger", held_dispute: "Held for dispute", failed: "Failed" };
const routingLabel = (row: Settlement) => row.routingMode === "mode_a_direct" ? "School-owned merchant" : "Melo split payout";
const hasClearingEvidence = (row: Settlement) => row.providerMode !== "test" && row.clearingCycle === "provider_reported" && Boolean(row.providerSettlementReference && row.providerClearingCycle);
const hasPaystackBatch = (row: Settlement) => row.providerMode === "live" && row.providerSettlementObservedAt !== undefined && hasClearingEvidence(row);

export default function SettlementsPage() {
  const { workspaceAccess } = useAuth();
  const features = useAdminFeatures();
  const [picked, setPicked] = useState<string>();
  const [showExplainer, setShowExplainer] = useState(false);
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const canViewBillingReports = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.reports.view");
  const canViewCollections = canViewBillingReports && features?.collectionsV2 === true;
  const allowed = useQuery(api.functions.academic.rbac.hasViewerCapability, schoolId ? { schoolId, capability: "finance.settlements.view" } : "skip");
  const rows = useQuery(api.functions.academic.commercial.getSettlementLedger, schoolId && allowed ? { schoolId, limit: 100 } : "skip");
  const selected = rows?.find(row => row._id === picked);
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow={<>Finance <ChevronRight className="size-3" aria-hidden="true" /> Settlements</>}
      title="Settlement records" description="Recent records only (up to 100). This is not a bank balance." />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {canViewBillingReports && <Link href="/billing" className={workspaceControlClass}><ArrowLeft className="size-3.5" aria-hidden="true" />Back to Payments</Link>}
        {canViewBillingReports && <Link href="/billing/subscription" className={workspaceControlClass}>Melo subscription</Link>}
      </div>
      <button type="button" onClick={() => setShowExplainer(prev => !prev)} aria-expanded={showExplainer} className={workspaceControlClass}>
        <Info className="size-3.5" aria-hidden="true" />How split settlements work
      </button>
    </div>
    {showExplainer && (
      <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4 text-xs space-y-1.5">
        <p className="font-extrabold">How Melo split payouts balance every kobo</p>
        <p className="text-ui-fg-muted">
          Full invoice payments add the Portal service fee on top so 100% of the school fee settles to your bank.
          Proportional partial payments collect the matching share of the period SaaS fee inside the installment while adding processing on top, crediting the invoice by the exact net school payout.
          Refunds and disputes are recorded as append-only legs and reopen student SaaS status on full reversals.
        </p>
      </div>
    )}
    {allowed === false ? <p role="alert">Settlement access denied.</p> : !rows ? <p role="status">Loading settlement records…</p> : <>
      <WorkspaceRecordList title="School fee settlements" description="Read only · itemized Mode B split and Mode A merchant records"
        columns={["Transaction", "Clearing evidence", "Gross", "Ledger status", "Net payout", "Recorded (WAT)", ""]}
        empty="No settlement records." note="A ledger row alone does not confirm that funds reached the bank."
        rows={rows.map(row => ({ id: row._id, onSelect: () => setPicked(row._id), cells: [
          <WorkspaceRecordCell key="transaction" value={row.transactionRef} detail={`${routingLabel(row)}${row.transactionKind ? ` · ${row.transactionKind.replace("_", " ")}` : ""}`} />,
          <WorkspaceRecordCell key="clearing" value={row.providerMode === "test" ? "Test mode" : hasClearingEvidence(row) ? "Provider reported" : "No clearing evidence"}
            detail={row.providerMode === "test" ? "No bank payout" : hasPaystackBatch(row) ? `Paystack batch ${row.providerSettlementReference}` : undefined} />,
          <WorkspaceRecordCell key="gross" value={formatBillingMinor(row.grossAmountKobo, row.currency)} />,
          <StatusBadge key="status" label={statusLabel[row.status]} tone={row.status === "failed" ? "error" : row.status === "settled" ? "neutral" : "warning"} borderStyle={row.status === "failed" ? "dotted" : row.status === "settled" ? "solid" : "dashed"} className="!whitespace-normal !rounded-md !text-[10px] !leading-4" />,
          <WorkspaceRecordCell key="payout" value={formatBillingMinor(row.netPayoutKobo, row.currency)} detail={row.destinationAccount ?? "Payout not confirmed here"} />,
          <span key="recorded" className="text-[11px] text-ui-fg-muted">{row.createdAt ? billingTime(row.createdAt) : "Date unavailable"}</span>,
        ] }))} />
      {canViewCollections && <Link href="/billing/collections" className="inline-flex min-h-11 items-center justify-self-end text-xs font-extrabold text-ui-accent-fg hover:underline">Collections</Link>}
      {selected && <WorkspaceDialog title="Settlement details" description={selected.transactionRef} placement="right" wide onClose={() => setPicked(undefined)}>
        <SettlementDetails row={selected} />
      </WorkspaceDialog>}
    </>}
  </div>;
}

function SettlementDetails({ row }: { row: Settlement }) {
  const money = (minor: number) => formatBillingMinor(minor, row.currency);
  const feeLabel =
    row.actualPaystackFeeKobo !== undefined
      ? "Provider fee"
      : row.routingMode === "mode_b_split"
        ? "Provider fee (estimated)"
        : "Provider fee (unavailable)";
  const feeDisplay =
    row.actualPaystackFeeKobo !== undefined
      ? money(row.actualPaystackFeeKobo)
      : row.routingMode === "mode_b_split"
        ? money(row.paystackFeeKobo)
        : "Unavailable";
  const amountRows: Array<[string, string]> = [
    ["Gross transaction", money(row.grossAmountKobo)],
    [feeLabel, feeDisplay],
    ["Melo collection fee", money(row.platformFeeKobo)],
    ["Recorded net payout", money(row.netPayoutKobo)],
  ];
  if ((row.meloSaasFeeKobo ?? 0) > 0 || (row.meloConvenienceFeeKobo ?? 0) > 0) {
    amountRows.push(["Melo SaaS share", money(row.meloSaasFeeKobo ?? 0)]);
    amountRows.push(["Convenience fee", money(row.meloConvenienceFeeKobo ?? 0)]);
  }
  if (row.feeVarianceKobo !== undefined && row.feeVarianceKobo !== 0) {
    amountRows.push(["Paystack fee variance", `${row.feeVarianceKobo > 0 ? "+" : ""}${money(row.feeVarianceKobo)}`]);
  }
  if ((row.duplicateSaasCreditKobo ?? 0) > 0) {
    amountRows.push(["Concurrent double-pay credit", money(row.duplicateSaasCreditKobo!)]);
  }
  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
      <div><p className="text-xs text-ui-fg-muted">Gross transaction</p><p className="text-[32px] font-extrabold leading-tight tracking-tight tabular-nums">{money(row.grossAmountKobo)}</p><p className="text-xs text-ui-fg-muted">{routingLabel(row)}</p></div>
      <StatusBadge label={statusLabel[row.status]} />
    </div>
    <WorkspaceDetail title="Recorded amounts" description="These amounts are not proof that funds reached the bank." rows={amountRows} />
    <WorkspaceDetail title="Adjustments" rows={(["refund", "dispute", "adjustment"] as const).map(kind => [
      kind.charAt(0).toUpperCase() + kind.slice(1),
      row.legs.some(leg => leg.kind === kind) ? <span className="grid gap-1">{row.legs.filter(leg => leg.kind === kind).map(leg => <span key={leg._id}>{money(leg.amountMinor)} · {leg.evidenceReference}</span>)}</span> : "Not recorded separately",
    ])} />
    {row.providerMode === "test" ? <WorkspaceDetail title="Test payment" description="Test payments do not reach the bank or receive bank clearing evidence." /> :
      hasClearingEvidence(row) ? <WorkspaceDetail title="Provider clearing evidence" rows={[
        [hasPaystackBatch(row) ? "Paystack batch" : "Settlement reference", row.providerSettlementReference],
        ["Clearing cycle", row.providerClearingCycle],
        ...(hasPaystackBatch(row) && row.status === "settled" && row.settledAt
          ? [["Paystack payout date (WAT)", billingTime(row.settledAt, true)] as [string, string]]
          : row.estimatedSettlementDate
            ? [["Reported batch date (WAT)", billingTime(row.estimatedSettlementDate, true)] as [string, string]]
            : []),
      ]} /> : <WorkspaceDetail title="Verified clearing evidence unavailable" description="No verified payout date is available for this record." />}
  </div>;
}
