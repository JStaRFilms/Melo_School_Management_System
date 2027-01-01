import { StatusBadge, WorkspaceDetail } from "@school/ui";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";
import type { CollectionStudent } from "./collections-data";
import { billingDate } from "../components/BillingRecordDetails";

export function zeroBalanceLabel(student: CollectionStudent) {
  if (student.status !== "waived") return undefined;
  return student.discountMinor > 0 || student.fundingMinor.waiver > 0 ? "Fully reduced" : "No balance";
}

export function StudentBalance({ fees, money }: {
  fees: FunctionReturnType<typeof api.functions.billingCollections.getStudentTermFees>; money: (minor: number) => string;
}) {
  if (!fees.invoices.length) return <WorkspaceDetail title="No issued fees for this term" />;
  const { totals, invoices, payments } = fees;
  const { family, sponsor, grant, loan, legacyUnattributed, waiver } = totals.fundingMinor;
  const funding: [string, number][] = [["Family", family], ["Sponsor", sponsor], ["Grant", grant], ["Loan", loan]];
  if (legacyUnattributed !== 0) funding.push(["Source not recorded", legacyUnattributed]);
  const zeroLabel = totals.unpaidMinor === 0 && totals.collectedMinor === 0
    ? totals.discountMinor > 0 || waiver > 0 ? "Fully reduced" : "No balance" : undefined;
  const classNames = [...new Set(invoices.flatMap(row => row.className ? [row.className] : []))];

  return <div className="grid gap-2.5">
    <section aria-label="Outstanding balance" className="flex flex-wrap items-start justify-between gap-2 rounded-[14px] border border-ui-border bg-[color:var(--melo-nav-selected)] px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-bold">Still due</p>
        <p className="break-words text-[29px] font-extrabold leading-tight tracking-[-.045em] tabular-nums">{money(totals.unpaidMinor)}</p>
        <p className="mt-1 text-xs text-ui-fg-muted">{money(totals.expectedMinor)} net billed · {money(totals.collectedMinor)} applied</p>
        {classNames.length > 0 && <p className="mt-1 text-xs text-ui-fg-muted">Billed for {classNames.join(", ")}</p>}
      </div>
      {zeroLabel ? <StatusBadge label={zeroLabel} /> : <StatusBadge paymentStatus={totals.unpaidMinor === 0 ? "paid" : totals.collectedMinor > 0 ? "part_paid" : "unpaid"} />}
    </section>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))] gap-2.5">
      <WorkspaceDetail title="Fees and reductions" rows={[
        ["Term & regular bills", money(totals.termAndRegularBilledMinor)], ["Past-due bills", money(totals.pastDueBilledMinor)],
        ["Discounts", money(totals.discountMinor ? -totals.discountMinor : 0)], ["Waivers", money(waiver ? -waiver : 0)],
        ["Net billed", money(totals.expectedMinor)],
      ]} />
      <WorkspaceDetail title="Payments applied" rows={[
        ...funding.map<[string, string]>(([name, amount]) => [name, money(amount)]), ["Total applied", money(totals.collectedMinor)],
      ]} />
    </div>
    <WorkspaceDetail title="Invoices" rows={invoices.map(invoice => [
      `${invoice.number} · ${billingDate(invoice.issuedAt)}`, `${money(invoice.billedMinor)} billed · ${money(invoice.dueMinor)} due`,
    ])} />
    <WorkspaceDetail title="Receipts" description={payments.length ? "Amounts applied to this term’s invoices." : "No receipts applied to this term’s invoices."}
      rows={payments.map(payment => [`${payment.reference} · ${billingDate(payment.receivedAt)}`, money(payment.amountMinor)])} />
  </div>;
}
