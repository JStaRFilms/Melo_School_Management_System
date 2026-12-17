import React from "react";
import { ChevronDown } from "lucide-react";

export type InvoiceBankInstructions = {
  bankName: string;
  accountName: string;
  accountNumber: string;
  currency: string;
  sortCode?: string;
  transferNote?: string;
  label?: string;
  branch?: string;
  iban?: string;
  swift?: string;
};
const bankFields = [
  ["Bank", "bankName"], ["Account name", "accountName"], ["Account number", "accountNumber"],
  ["Currency", "currency"], ["Branch", "branch"], ["Sort code", "sortCode"], ["IBAN", "iban"],
  ["SWIFT / BIC", "swift"], ["Instructions", "transferNote"],
] as const;

/** Group by all issued details, not by bank name, account number, or current bank ID alone. */
export function groupInvoiceBankInstructions(invoices: {
  reference: string; currency: string; instructions?: InvoiceBankInstructions | null;
}[]) {
  const groups = new Map<string, { references: string[]; instructions: InvoiceBankInstructions | null }>();
  for (const invoice of invoices) {
    const instructions = invoice.instructions?.currency === invoice.currency ? invoice.instructions : null;
    const key = instructions ? JSON.stringify([...bankFields.map(([, field]) => instructions[field]), instructions.label]) : "missing";
    const group = groups.get(key);
    if (group) group.references.push(invoice.reference);
    else groups.set(key, { references: [invoice.reference], instructions });
  }
  return [...groups.values()];
}

/** Receives an authorized issued snapshot only. Never fetches current bank configuration. */
export function InvoicePaymentInstructions({
  instructions,
  payable,
  reference,
  presentation = "print",
}: {
  instructions?: InvoiceBankInstructions | null;
  payable: boolean;
  reference: string | readonly string[];
  presentation?: "print" | "inline" | "disclosure";
}) {
  if (!payable) return null;
  const references = typeof reference === "string" ? reference : reference.join(", ");
  if (presentation === "print") return (
    <section className="break-inside-avoid rounded border border-[color:var(--melo-document-rule)] px-2.5 py-2 [overflow-wrap:anywhere]">
      <h3 className="mb-1 text-[13px] font-extrabold">Bank transfer</h3>
      {instructions ? <>
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4 print:grid-cols-4">
          {[...bankFields.slice(0, 3).map(([label, field]) => [label, instructions[field]]),
            [typeof reference !== "string" && reference.length > 1 ? "Payment references" : "Payment reference", references],
            ...bankFields.slice(4, -1).map(([label, field]) => [label, instructions[field]]),
          ].map(([label, value]) => value && <div key={label}>
            <dt className="text-[10px] text-[color:var(--melo-document-muted)]">{label}</dt><dd className="font-bold">{value}</dd>
          </div>)}
        </dl>
        <p className="mt-1 text-[10px] text-[color:var(--melo-document-muted)]">Currency: {instructions.currency}. Use the reference for the invoice you are paying.{instructions.transferNote && ` ${instructions.transferNote}`}</p>
      </> : <p>Bank transfer details are unavailable for {references}. Contact the school for payment instructions.</p>}
    </section>
  );
  const details = instructions ? (
    <dl className="space-y-1 break-words">
      {bankFields.map(([label, field]) => instructions[field] && (
        <div key={label}>
          <dt className="inline font-medium">{label}: </dt>
          <dd className="inline">{instructions[field]}</dd>
        </div>
      ))}
      <div>
        <dt className="inline font-medium">Payment reference: </dt>
        <dd className="inline">{references}</dd>
      </div>
    </dl>
  ) : (
    <p>
      Bank transfer details are unavailable for this invoice. Contact the
      school for payment instructions.
    </p>
  );

  if (presentation === "disclosure") {
    if (!instructions) return null;
    return (
      <details className="group border-t border-ui-border text-sm text-ui-fg">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm font-semibold text-ui-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
          Bank transfer details
        </summary>
        <div className="pb-1 text-ui-fg-muted">{details}</div>
      </details>
    );
  }

  return (
    <section className="space-y-2 border-t border-ui-border pt-3 text-sm text-ui-fg">
      <h4 className="font-semibold">Bank transfer</h4>
      <div className="text-ui-fg-muted">{details}</div>
    </section>
  );
}
