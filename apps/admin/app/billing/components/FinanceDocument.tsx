import { School } from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";
import { InvoicePaymentInstructions, groupInvoiceBankInstructions } from "@school/shared";
import { StatusBadge } from "@school/ui";
import type { ReactNode } from "react";
import type { BillingDashboardData } from "../types";
import { billingDate, invoiceBadge, type InvoiceRow } from "./BillingRecordDetails";

type BankInvoice = Pick<InvoiceRow["invoice"], "balanceDue" | "status" | "invoiceNumber" | "currency" | "paymentInstructions">;
type StatementProjection = FunctionReturnType<typeof api.functions.billing.getPrintableStudentStatement>;
export type StudentStatement = Omit<StatementProjection, "invoices"> & {
  invoices: (Omit<StatementProjection["invoices"][number], "invoice"> & {
    invoice: BankInvoice & Pick<InvoiceRow["invoice"], "_id" | "issuedAt" | "totalAmount" | "amountPaid">;
  })[];
};

const rule = "border-[color:var(--melo-document-rule)]";
const muted = "text-[color:var(--melo-document-muted)]";
const shade = "bg-[color:var(--melo-document-shade)]";
const sectionTitle = "mb-1 text-[13px] font-extrabold";
const tableClass = "w-full border-collapse text-left text-[11px] tabular-nums max-sm:text-[10px] print:text-[11px]";
const heading = `border-y ${rule} ${shade} px-1.5 py-1 text-[10px] font-extrabold`;
const cell = `border-b ${rule} px-1.5 py-[4px] align-top`;
const amountCell = `${cell} whitespace-nowrap text-right`;

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={className}><dt className={`text-[10px] ${muted}`}>{label}</dt><dd className="font-bold">{children}</dd></div>;
}

function Transfers({ invoices }: { invoices: { invoice: BankInvoice }[] }) {
  const groups = groupInvoiceBankInstructions(invoices.filter(({ invoice }) => invoice.balanceDue > 0 &&
    ["issued", "overdue", "partially_paid"].includes(invoice.status)).map(({ invoice }) => ({
    reference: invoice.invoiceNumber, currency: invoice.currency, instructions: invoice.paymentInstructions,
  })));
  return groups.map(({ references, instructions }) => <InvoicePaymentInstructions
    key={JSON.stringify(references)} reference={references} instructions={instructions} payable />);
}

export function FinanceDocument({ row, school, statement, asOf }: {
  row: InvoiceRow; school: BillingDashboardData["school"]; statement?: StudentStatement; asOf: number;
}) {
  const { invoice, studentName, className, termName, sessionName } = row;
  const { currency } = invoice;
  const format = new Intl.NumberFormat("en-NG", { style: "currency", currency });
  const money = (amount: number) => format.format(amount);
  const dueMinor = statement?.invoices.reduce((sum, entry) => sum + Math.round(entry.invoice.balanceDue * 100), 0);
  const badge = statement
    ? dueMinor ? { label: "Balance due", tone: "error", borderStyle: "dotted" } as const : { label: "No balance due", tone: "success" } as const
    : invoice.status === "waived" || (invoice.status === "paid" && invoice.amountPaid === 0 && (invoice.discountAmount > 0 || invoice.waiverAmount > 0))
      ? { label: "Reduced", tone: "info", borderStyle: "dashed" } as const : invoiceBadge(invoice);

  return <div className="space-y-2.5 [overflow-wrap:anywhere]">
    <header className="flex break-inside-avoid items-start justify-between gap-2 border-b-2 border-current pb-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-current sm:size-9"><School className="size-4" aria-hidden="true" /></span>
        <div>
          <p className="text-[13px] font-extrabold sm:text-[15px]">{school.name}</p>
          {school.address && <p className={muted}>{school.address}</p>}
          {school.contactEmail && <p className={muted}>{school.contactEmail}</p>}
        </div>
      </div>
      <div className="min-w-0 text-right">
        <p className="font-mono text-[8px] font-bold uppercase tracking-widest">School fees · {currency}</p>
        <h3 className="text-base font-extrabold leading-tight tracking-tight sm:text-2xl print:text-2xl">{statement ? "Statement of account" : "Student invoice"}</h3>
        <p>{statement ? `As of ${billingDate(asOf, true)}` : invoice.invoiceNumber}</p>
      </div>
    </header>
    <dl className={`grid break-inside-avoid grid-cols-2 gap-x-2 gap-y-1.5 border-b pb-2.5 sm:grid-cols-4 print:grid-cols-4 ${rule}`}>
      <Field label="Student" className="sm:col-span-2 print:col-span-2">{studentName}</Field>
      <Field label={statement ? `Class on ${invoice.invoiceNumber}` : "Class"}>{className}</Field>
      <Field label="Status"><StatusBadge {...badge} className="!rounded !px-1 !py-0 !text-[9px] !leading-[14px]" /></Field>
      <Field label={statement ? `Term on ${invoice.invoiceNumber}` : "Term"}>{termName} · {sessionName}</Field>
      {statement ? <Field label="Activity covered" className="col-span-2">All available terms · {currency}</Field> : <>
        <Field label="Issued">{billingDate(invoice.issuedAt, true)}</Field>
        <Field label="Due">{billingDate(invoice.dueDate, true)}</Field>
      </>}
    </dl>
    {statement ? <StatementBody statement={statement} money={money} currency={currency} /> : <>
      <Transfers invoices={[row]} />
      <section aria-label="Fees and charges">
        <h3 className={sectionTitle}>Fees and charges</h3>
        <table className={tableClass}>
          <thead><tr>
            <th scope="col" className={`${heading} w-[37%]`}>Description</th><th scope="col" className={`${heading} w-1/5`}>Category</th>
            <th scope="col" className={heading}>Requirement</th><th scope="col" className={`${heading} text-right`}>Amount</th>
          </tr></thead>
          <tbody>{invoice.lineItems.map(item => {
            const excluded = item.isOptional && item.isSelected === false;
            return <tr key={item.id}>
              <th scope="row" className={`${cell} font-bold`}>{item.label}</th><td className={`${cell} capitalize`}>{item.category}</td>
              <td className={cell}>{item.isOptional ? (excluded ? "Optional · Not billed" : "Optional · Included") : "Required"}</td>
              <td className={amountCell}>{excluded ? "–" : money(item.amount)}</td>
            </tr>;
          })}</tbody>
        </table>
      </section>
      <dl className="ml-auto w-full max-w-[310px] break-inside-avoid tabular-nums">
        {([["Subtotal", invoice.subtotal], ["Discounts", invoice.discountAmount ? -invoice.discountAmount : 0], ["Waivers", invoice.waiverAmount ? -invoice.waiverAmount : 0],
          ["Net billed", invoice.totalAmount], ["Payments applied", invoice.amountPaid]] as const).map(([label, amount]) =>
          <div key={label} className={`flex justify-between gap-2 border-b px-1 py-[3px] ${rule}`}><dt>{label}</dt><dd className="font-bold">{money(amount)}</dd></div>)}
        <Balance label="Balance due" amount={money(invoice.balanceDue)} />
      </dl>
      <footer className={`border-t pt-1.5 text-[10px] ${rule} ${muted}`}>Only included items are counted in the subtotal.</footer>
    </>}
  </div>;
}

function Balance({ label, amount }: { label: string; amount: string }) {
  return <div className={`flex break-inside-avoid justify-between gap-2 border-y-2 border-current px-2 py-1.5 text-[13px] font-extrabold tabular-nums ${shade}`}>
    <dt>{label}</dt><dd>{amount}</dd>
  </div>;
}

function StatementBody({ statement, money, currency }: { statement: StudentStatement; money: (amount: number) => string; currency: string }) {
  const { invoices, activity } = statement;
  const total = (key: "totalAmount" | "amountPaid" | "balanceDue") => invoices.reduce((sum, row) => sum + Math.round(row.invoice[key] * 100), 0);
  const rows = [...invoices.map(({ invoice, termName, sessionName, className }) => ({
    key: invoice._id, at: invoice.issuedAt, kind: "Invoice", reference: invoice.invoiceNumber,
    description: `${termName} · ${sessionName} · ${className}`, debit: Math.round(invoice.totalAmount * 100), credit: 0,
  })), ...activity.map(entry => ({ ...entry, description: entry.invoiceNumbers.join(", "),
    debit: Math.max(0, -entry.amountMinor), credit: Math.max(0, entry.amountMinor),
  }))].sort((a, b) => a.at - b.at);
  let running = 0;
  const ledger: (typeof rows[number] & { balance: number })[] = [];
  for (const row of rows) {
    running += row.debit - row.credit;
    ledger.push({ ...row, balance: running });
  }
  const reconciled = statement.reconciled && running === total("balanceDue");
  const number = (minor: number) => money(minor / 100);

  return <>
    <dl className={`grid break-inside-avoid grid-cols-3 rounded border ${rule}`}>
      {([["Total charges", "totalAmount"], ["Net payments", "amountPaid"], ["Net balance due", "balanceDue"]] as const).map(([label, key], index) =>
        <Field key={label} label={label} className={`px-2 py-1.5 tabular-nums ${index ? `border-l ${rule}` : ""}`}>
          <span className="text-[13px] font-extrabold sm:text-base">{number(total(key))}</span>
        </Field>)}
    </dl>
    {!reconciled && <p role="note" className={`break-inside-avoid rounded border px-2 py-1.5 ${rule}`}>
      The activity below does not add up to the balances on the invoices. Running balances are not shown.
    </p>}
    <section aria-label="Account activity">
      <h3 className={sectionTitle}>Account activity</h3>
      {ledger.length ? <table className={`finance-ledger ${tableClass}`}>
        <thead><tr>
          {(["Date", "Type", "Reference / description", "Debit", "Credit", ...(reconciled ? ["Running balance"] : [])]).map((label, index) =>
            <th key={label} scope="col" className={`${heading} ${index >= 3 ? "w-[15%] text-right" : index === 2 ? "w-[30%]" : ""}`}>{label}</th>)}
        </tr></thead>
        <tbody>{ledger.map(entry => <tr key={entry.key}>
          <td className={`${cell} whitespace-nowrap`}>{billingDate(entry.at, true)}</td><td className={cell}>{entry.kind}</td>
          <th scope="row" className={`${cell} text-left`}><span className="font-extrabold">{entry.reference}</span><span className={`block text-[10px] font-normal ${muted}`}>{entry.description}</span></th>
          {([ ["Debit", entry.debit], ["Credit", entry.credit], ...(reconciled ? [["Running balance", entry.balance] as const] : []) ] as const)
            .map(([label, value]) => <td key={label} className={amountCell}><span aria-hidden="true" className="finance-ledger-label">{label}</span>{value || label === "Running balance" ? number(value) : "–"}</td>)}
        </tr>)}</tbody>
      </table> : <p>No issued invoices in {currency}.</p>}
    </section>
    <dl><Balance label={reconciled ? "Final balance due" : "Balance due on invoices"} amount={number(total("balanceDue"))} /></dl>
    <Transfers invoices={invoices} />
    <footer className={`border-t pt-1.5 text-[10px] ${rule} ${muted}`}>Charges use current invoice totals after discounts and waivers. Payments show only amounts applied to these invoices.</footer>
    <style>{`
      .finance-ledger-label { display: none; }
      @media screen and (max-width: 639px) {
        .finance-ledger, .finance-ledger tbody { display: block; }
        .finance-ledger thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
        .finance-ledger tr { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); padding: 4px 0; border-top: 1px solid var(--melo-document-rule); }
        .finance-ledger td, .finance-ledger th { border: 0; padding: 1px 3px; }
        .finance-ledger tr > :nth-child(1), .finance-ledger tr > :nth-child(2) { grid-column: span 3; }
        .finance-ledger tr > :nth-child(2) { text-align: right; font-weight: 800; }
        .finance-ledger tbody th { grid-column: 1 / -1; }
        .finance-ledger tr > :nth-child(n+4) { grid-column: span 2; text-align: left; white-space: normal; }
        .finance-ledger-label { display: block; font-size: 9px; color: var(--melo-document-muted); }
      }
    `}</style>
  </>;
}
