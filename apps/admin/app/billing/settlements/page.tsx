"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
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
const routingLabel = (row: Settlement) => row.routingMode === "mode_a_direct" ? "School-owned merchant" : "Historical split record";
const hasClearingEvidence = (row: Settlement) => row.clearingCycle === "provider_reported" && Boolean(row.providerSettlementReference && row.providerClearingCycle);

export default function SettlementsPage() {
  const { workspaceAccess } = useAuth();
  const features = useAdminFeatures();
  const [picked, setPicked] = useState<string>();
  const schoolId = workspaceAccess?.state === "ready" ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const canViewBillingReports = workspaceAccess?.state === "ready" && workspaceAccess.effectiveCapabilities.includes("finance.reports.view");
  const canViewCollections = canViewBillingReports && features?.collectionsV2 === true;
  const allowed = useQuery(api.functions.academic.rbac.hasViewerCapability, schoolId ? { schoolId, capability: "finance.settlements.view" } : "skip");
  const rows = useQuery(api.functions.academic.commercial.getSettlementLedger, schoolId && allowed ? { schoolId, limit: 100 } : "skip");
  const selected = rows?.find(row => row._id === picked);
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow={<>Finance <ChevronRight className="size-3" aria-hidden="true" /> Settlements</>}
      title="Settlement records" description="Recent records only (up to 100). This is not a bank balance." />
    {canViewBillingReports && <div><Link href="/billing" className={workspaceControlClass}><ArrowLeft className="size-3.5" aria-hidden="true" />Back to Payments</Link></div>}
    {allowed === false ? <p role="alert">Settlement access denied.</p> : !rows ? <p role="status">Loading settlement records…</p> : <>
      <WorkspaceRecordList title="School fee settlements" description="Read only · separate from Melo subscription billing"
        columns={["Transaction", "Clearing evidence", "Gross", "Ledger status", "Payout evidence", "Recorded (WAT)", ""]}
        empty="No settlement records." note="A ledger row alone does not confirm that funds reached the bank."
        rows={rows.map(row => ({ id: row._id, onSelect: () => setPicked(row._id), cells: [
          <WorkspaceRecordCell key="transaction" value={row.transactionRef} detail={routingLabel(row)} />,
          <WorkspaceRecordCell key="clearing" value={hasClearingEvidence(row) ? "Provider reported" : "No clearing evidence"} />,
          <WorkspaceRecordCell key="gross" value={formatBillingMinor(row.grossAmountKobo, row.currency)} />,
          <StatusBadge key="status" label={statusLabel[row.status]} tone={row.status === "failed" ? "error" : row.status === "settled" ? "neutral" : "warning"} borderStyle={row.status === "failed" ? "dotted" : row.status === "settled" ? "solid" : "dashed"} className="!whitespace-normal !rounded-md !text-[10px] !leading-4" />,
          <span key="payout" className="text-[11px] text-ui-fg-muted">Payout not confirmed here</span>,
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
  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
      <div><p className="text-xs text-ui-fg-muted">Gross transaction</p><p className="text-[32px] font-extrabold leading-tight tracking-tight tabular-nums">{money(row.grossAmountKobo)}</p><p className="text-xs text-ui-fg-muted">{routingLabel(row)}</p></div>
      <StatusBadge label={statusLabel[row.status]} />
    </div>
    <WorkspaceDetail title="Recorded amounts" description="These amounts are not proof that funds reached the bank." rows={[
      ["Gross transaction", money(row.grossAmountKobo)], ["Provider fee", money(row.paystackFeeKobo)],
      ["Melo collection fee", money(row.platformFeeKobo)], ["Recorded net payout", money(row.netPayoutKobo)],
    ]} />
    <WorkspaceDetail title="Adjustments" rows={(["refund", "dispute", "adjustment"] as const).map(kind => [
      kind.charAt(0).toUpperCase() + kind.slice(1),
      row.legs.some(leg => leg.kind === kind) ? <span className="grid gap-1">{row.legs.filter(leg => leg.kind === kind).map(leg => <span key={leg._id}>{money(leg.amountMinor)} · {leg.evidenceReference}</span>)}</span> : "Not recorded separately",
    ])} />
    {hasClearingEvidence(row) ? <WorkspaceDetail title="Provider clearing evidence" description="This information is not a guarantee of payout." rows={[
      ["Settlement reference", row.providerSettlementReference], ["Clearing cycle", row.providerClearingCycle],
      ["Estimated date", row.estimatedSettlementDate ? billingTime(row.estimatedSettlementDate, true) : "Unavailable"],
    ]} /> : <WorkspaceDetail title="Verified clearing evidence unavailable" description="No verified payout date is available for this record." />}
  </div>;
}
