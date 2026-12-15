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
/** Receives an authorized issued snapshot only. Never fetches current bank configuration. */
export function InvoicePaymentInstructions({
  instructions,
  payable,
  reference,
  presentation = "print",
}: {
  instructions?: InvoiceBankInstructions | null;
  payable: boolean;
  reference: string;
  presentation?: "print" | "inline" | "disclosure";
}) {
  if (!payable) return null;
  const details = instructions ? (
    <dl className="space-y-1 break-words">
      {(
        [
          ["Bank", instructions.bankName],
          ["Account name", instructions.accountName],
          ["Account number", instructions.accountNumber],
          ["Currency", instructions.currency],
          ["Branch", instructions.branch],
          ["Sort code", instructions.sortCode],
          ["IBAN", instructions.iban],
          ["SWIFT / BIC", instructions.swift],
          ["Instructions", instructions.transferNote],
        ] as const
      ).map(([label, value]) =>
        value ? (
          <div key={label}>
            <dt className="inline font-medium">{label}: </dt>
            <dd className="inline">{value}</dd>
          </div>
        ) : null,
      )}
      <div>
        <dt className="inline font-medium">Payment reference: </dt>
        <dd className="inline">{reference}</dd>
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

  if (presentation === "inline") {
    return (
      <section className="space-y-2 border-t border-ui-border pt-3 text-sm text-ui-fg">
        <h4 className="font-semibold">Bank transfer</h4>
        <div className="text-ui-fg-muted">{details}</div>
      </section>
    );
  }

  return (
    <section className="my-3 break-inside-avoid border-t border-slate-300 pt-3 text-sm text-slate-900">
      <h3 className="font-semibold">Bank transfer · {reference}</h3>
      {details}
    </section>
  );
}
