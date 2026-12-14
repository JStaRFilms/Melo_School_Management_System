"use client";

import { useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspacePanel, workspaceControlClass } from "@school/ui";
import type { CommercialSchool } from "./SplitRoutingAndReceivables";
import { CorrectInvoiceDialog, IssueInvoiceDialog, PublishPriceDialog, RecordContractDialog, type CommercialData } from "./CommercialRecordForms";
import { cadenceLabel, currencyAmount, utcDay } from "./display";

const commercial = api.functions.academic.commercial;
const panelBody = "space-y-3 px-3 pb-3 text-sm sm:px-4";
const recordList = "divide-y divide-ui-border border-y border-ui-border";
const recordRow = "grid min-w-0 gap-2 py-3 [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start";

export function CommercialRecords({ school }: { school?: CommercialSchool }) {
  const schoolId = school?.schoolId;
  const rates = usePaginatedQuery(commercial.listCommercialRateVersions, {}, { initialNumItems: 100 });
  const contracts = usePaginatedQuery(commercial.listCommercialContracts, schoolId ? { schoolId } : "skip", { initialNumItems: 100 });
  const records = useQuery(commercial.getCommercialWorkspace, schoolId ? { schoolId } : "skip");
  const [dialog, setDialog] = useState<"publish" | "contract" | "issue" | { invoice: CommercialData["invoices"][number]; effectiveMinor: number | null }>();
  const close = () => setDialog(undefined);
  const canWrite = school?.status === "active" && records?.canWrite;
  const moreRates = (rates.status === "CanLoadMore" || rates.status === "LoadingMore") && <button className={workspaceControlClass} type="button" disabled={rates.status === "LoadingMore"} onClick={() => rates.loadMore(100)}>{rates.status === "LoadingMore" ? "Loading more prices…" : "Load more prices"}</button>;
  const moreContracts = (contracts.status === "CanLoadMore" || contracts.status === "LoadingMore") && <button className={workspaceControlClass} type="button" disabled={contracts.status === "LoadingMore"} onClick={() => contracts.loadMore(100)}>{contracts.status === "LoadingMore" ? "Loading more contracts…" : "Load more contracts"}</button>;

  return <div className="space-y-4">
    {school && <p className="text-sm text-ui-fg-muted">Test and Live apply to payment records, not prices, contracts or invoices.</p>}
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <WorkspacePanel compact title="Prices" description="Published prices do not change existing contracts.">
        <div className={panelBody}>
          {canWrite ? <button className={workspaceControlClass} type="button" aria-haspopup="dialog" onClick={() => setDialog("publish")}>Publish a price version</button> : <p className="text-ui-fg-muted">Select an active school for the audit record before publishing a price.</p>}
          {rates.status === "LoadingFirstPage" ? <p role="status">Loading prices…</p> : rates.results.length === 0 ? <p className="text-ui-fg-muted">No prices have been published.</p> : <ul className={recordList}>
            {rates.results.map(row => <li className={recordRow} key={row._id}>
              <div><p className="font-bold">{row.name} · v{row.version}</p><p className="text-xs text-ui-fg-muted">{currencyAmount(row.rate.perStudentMinor, row.rate.currency)} per pupil {cadenceLabel(row.rate.cadence)} · Effective {utcDay(row.effectiveFrom)} (UTC)</p></div>
              <span><StatusBadge label="Price version" /></span>
            </li>)}
          </ul>}
          {moreRates}
        </div>
      </WorkspacePanel>
      <WorkspacePanel compact title="School contracts" description="Each contract keeps the price and dates agreed for that school.">
        <div className={panelBody}>
          {!school ? <p className="text-ui-fg-muted">Choose a school to see its contracts.</p> : !records || contracts.status === "LoadingFirstPage" ? <p role="status">Loading school contracts…</p> : <>
            {canWrite && <button className={workspaceControlClass} type="button" aria-haspopup="dialog" disabled={rates.results.length === 0} onClick={() => setDialog("contract")}>Record a contract</button>}
            {records.legacy && <div className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">
              <p className="font-bold">Legacy subscription on record</p><p>The old subscription does not have a saved price snapshot. It is separate from any versioned contracts listed below.</p>
            </div>}
            {!contracts.results.length ? <p className="text-ui-fg-muted">No versioned contract on record.</p> : <ul className={recordList}>{contracts.results.map(row => <li className={recordRow} key={row._id}>
              <div><p className="font-bold">{row.code} · Contract v{row.version}</p><p className="text-xs text-ui-fg-muted">{currencyAmount(row.rate.perStudentMinor, row.rate.currency)} per pupil {cadenceLabel(row.rate.cadence)} · {utcDay(row.effectiveFrom)} to {utcDay(row.effectiveTo)} (UTC, end date excluded)</p>
                <details className="mt-1 text-xs"><summary className="w-fit cursor-pointer py-2 font-bold text-ui-accent-fg">View agreed terms</summary>
                  <p>Setup: {row.setupHandling === "waived" ? "Waived" : row.setupHandling === "previously_paid" ? "Previously paid" : currencyAmount(row.rate.setupMinor, row.rate.currency)} · Minimum {currencyAmount(row.rate.minimumMinor, row.rate.currency)} · Discount {row.rate.discountBps / 100}% · {row.rate.proration === "daily" ? "Covered days" : "Full period only"}</p>
                  {row.rate.bands.map(band => <p key={band.fromStudents}>{band.fromStudents} or more pupils: {currencyAmount(band.perStudentMinor, row.rate.currency)} per pupil</p>)}
                  <p>{row.setupReason}</p>{row.overrideReason && <p>Different price agreed: {row.overrideReason}</p>}
                </details>
              </div>
              <span><StatusBadge label={row.state === "current" ? "Current" : row.state === "future" ? "Upcoming" : "Ended"} tone={row.state === "current" ? "info" : "neutral"} /></span>
            </li>)}</ul>}
            {moreContracts}
          </>}
        </div>
      </WorkspacePanel>
    </div>
    <WorkspacePanel compact title="Contract invoices" description="Issuing an invoice does not charge the school or match a payment credit.">
      <div className={panelBody}>
        {!school ? <p className="text-ui-fg-muted">Choose a school to see its invoices.</p> : !records ? <p role="status">Loading contract invoices…</p> : <>
          {canWrite && <div className="space-y-2">
            <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setDialog("issue")} disabled={!records.rosterPreview || (!contracts.results.some(row => row.state === "current") && contracts.status === "Exhausted")}>Issue unpaid invoice</button>
            {!records.rosterPreview && <p className="text-status-warning-fg">This school has more than 500 pupil records. An invoice cannot be issued here.</p>}
          </div>}
          {records.truncated && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">Some histories are limited to the latest 100 records. Older invoices or corrections may not be shown.</p>}
          {!records.invoices.length ? <p className="text-ui-fg-muted">No versioned invoice on record. This does not mean the school owes ₦0.</p> : <ul className={recordList}>
            {records.invoices.map(invoice => {
              const corrections = records.corrections.filter(row => row.invoiceId === invoice._id);
              const voided = corrections.some(row => row.kind === "void");
              const total = invoice.totalMinor + corrections.reduce((sum, row) => sum + row.amountMinor, 0);
              return <li className={recordRow} key={invoice._id}>
                <div>
                  <p className="font-bold">{invoice.periodLabel} · {currencyAmount(invoice.totalMinor, invoice.rate.currency)} issued</p>
                  <p className="text-xs text-ui-fg-muted">{invoice.studentCount} billable, {invoice.excludedCount} excluded · {utcDay(invoice.periodStart)} to {utcDay(invoice.periodEnd)} (UTC, end date excluded)</p>
                  <details className="mt-1 text-xs"><summary className="w-fit cursor-pointer py-2 font-bold text-ui-accent-fg">View amounts and corrections</summary>
                    <p>Setup {currencyAmount(invoice.setupMinor, invoice.rate.currency)} · Discount {currencyAmount(invoice.discountMinor, invoice.rate.currency)} · Covered days {invoice.prorationNumerator}/{invoice.prorationDenominator}</p>
                    <p className="mt-1 font-bold">Invoice amount after corrections: {records.truncated ? "Not available in this view" : currencyAmount(total, invoice.rate.currency)}</p>
                    {corrections.length > 0 && <ul className="my-2 space-y-1">{corrections.map(row => <li key={row._id}>{row.kind} · {currencyAmount(row.amountMinor, invoice.rate.currency)} · {row.reason}</li>)}</ul>}
                    {canWrite && !voided && <button className={workspaceControlClass} type="button" aria-haspopup="dialog" onClick={() => setDialog({ invoice, effectiveMinor: records.truncated ? null : total })}>Record correction</button>}
                  </details>
                </div>
                <span><StatusBadge label={voided ? "Voided" : records.truncated ? "Issued" : "Issued · Unpaid"} tone={voided ? "neutral" : "warning"} borderStyle={voided ? "solid" : "dashed"} /></span>
              </li>;
            })}
          </ul>}
        </>}
      </div>
    </WorkspacePanel>
    {records && <details className="rounded-lg border border-ui-border bg-ui-surface px-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-bold text-ui-accent-fg">Contract payment activation</summary>
      <div className="space-y-2 pb-3 text-ui-fg-muted">
        <p>Purchase, split and recurring activation are not available for these contract records. This does not show whether parent payments are ready.</p>
        {records.mandates.length === 0 ? <p>No mandate recorded.</p> : <ul>{records.mandates.map(row => <li key={row.id}>Historical mandate: {row.recordedStatus} · Consent {row.consentRecorded ? "recorded" : "not recorded"}. This is not provider authorization.</li>)}</ul>}
      </div>
    </details>}
    {school && records && dialog === "publish" && <PublishPriceDialog schoolId={school.schoolId} schoolName={school.name} onClose={close} />}
    {school && records && dialog === "contract" && <RecordContractDialog schoolId={school.schoolId} schoolName={school.name} rates={rates.results} choices={records.choices} moreRates={moreRates} onClose={close} />}
    {school && records && dialog === "issue" && <IssueInvoiceDialog schoolId={school.schoolId} schoolName={school.name} contracts={contracts.results} roster={records.rosterPreview} moreContracts={moreContracts} onClose={close} />}
    {dialog && typeof dialog === "object" && <CorrectInvoiceDialog invoice={dialog.invoice} effectiveMinor={dialog.effectiveMinor} onClose={close} />}
  </div>;
}
