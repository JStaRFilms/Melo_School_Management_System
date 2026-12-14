import Link from "next/link";
import { MetricCard, WorkspacePanel, workspaceControlClass } from "@school/ui";
import type { InvoiceRow } from "./BillingRecordDetails";
import { formatMoney } from "../utils";

export function BillingOverview({ invoices, defaultCurrency, onViewPayments, onViewInvoices, canViewCollections, canViewMeloBalance }: {
  invoices: InvoiceRow[]; defaultCurrency: string; onViewPayments: () => void; onViewInvoices: () => void; canViewCollections: boolean;
  canViewMeloBalance: boolean;
}) {
  const totals = new Map<string, { billed: number; applied: number; due: number }>();
  for (const { invoice } of invoices) {
    if (invoice.status === "draft" || invoice.status === "cancelled") continue;
    const group = totals.get(invoice.currency) ?? { billed: 0, applied: 0, due: 0 };
    group.billed += Math.round(invoice.totalAmount * 100);
    group.applied += Math.round(invoice.amountPaid * 100);
    group.due += Math.round(invoice.balanceDue * 100);
    totals.set(invoice.currency, group);
  }
  if (!totals.size) totals.set(defaultCurrency, { billed: 0, applied: 0, due: 0 });
  return <>
    {canViewMeloBalance && <WorkspacePanel compact title="Melo subscription">
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border px-3.5 py-2">
        <p className="text-xs text-ui-fg-muted">View what your school owes Melo. This is separate from school fees.</p>
        <Link href="/billing/subscription" className={workspaceControlClass}>View Melo balance</Link>
      </div>
    </WorkspacePanel>}
    {[...totals].map(([currency, group]) => <section key={currency} aria-label={`${currency} invoice totals`} className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-ui-border bg-ui-border min-[721px]:grid-cols-3">
      <MetricCard compact grouped label="Net billed" value={formatMoney(group.billed / 100, currency)} hint="After discounts and waivers" />
      <MetricCard compact grouped label="Applied to invoices" value={formatMoney(group.applied / 100, currency)} hint="Not bank settlements" />
      <MetricCard compact grouped label="Outstanding" value={formatMoney(group.due / 100, currency)} hint="Across issued invoices" className="col-span-2 min-[721px]:col-span-1" />
    </section>)}
    <WorkspacePanel compact title="Payments and invoices">
      <ul className="divide-y divide-ui-border border-t border-ui-border text-sm">
        <OverviewRow title="Payments" description="See payment records and whether they were applied."><button type="button" className={workspaceControlClass} onClick={onViewPayments}>View payments</button></OverviewRow>
        <OverviewRow title="Invoices" description="Find an invoice, outstanding balance or statement."><button type="button" className={workspaceControlClass} onClick={onViewInvoices}>View invoices</button></OverviewRow>
        {canViewCollections && <OverviewRow title="Collections" description="Compare school and class balances by term."><Link href="/billing/collections" className={workspaceControlClass}>Open Collections</Link></OverviewRow>}
      </ul>
    </WorkspacePanel>
  </>;
}

function OverviewRow({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <li className="flex items-center justify-between gap-2 px-3.5 py-2"><div><p className="font-extrabold">{title}</p><p className="text-xs text-ui-fg-muted">{description}</p></div><div className="shrink-0">{children}</div></li>;
}
