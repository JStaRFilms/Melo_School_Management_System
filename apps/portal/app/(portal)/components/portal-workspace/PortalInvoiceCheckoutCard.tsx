"use client";

import { useState } from "react";
import { useQuery } from "convex/react";
import { ExternalLink, Info } from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import type { PortalBillingInvoice } from "@/portal-types";

export type PortalCheckoutOptions = { requestedAmount?: number; quote: string } | { oldestFirst: { amountMinor: number; confirmation: string } };

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency || "NGN",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency || "NGN"} ${amount.toLocaleString("en-NG", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}

export function PortalInvoiceCheckoutCard({
  invoice,
  allowPartialPayments,
  isPaying,
  disabled,
  onPayNow,
}: {
  invoice: PortalBillingInvoice;
  allowPartialPayments: boolean;
  isPaying: boolean;
  disabled: boolean;
  onPayNow: (
    invoice: PortalBillingInvoice,
    options: PortalCheckoutOptions,
  ) => Promise<void>;
}) {
  const [paymentMode, setPaymentMode] = useState<"full" | "partial">("full");
  const [customAmountInput, setCustomAmountInput] = useState("");
  const [showInfo, setShowInfo] = useState(false);

  const parsedCustomAmount =
    paymentMode === "partial" && customAmountInput.trim() !== ""
      ? Number(customAmountInput)
      : undefined;

  const validCustomNumber =
    parsedCustomAmount !== undefined &&
    Number.isFinite(parsedCustomAmount) &&
    parsedCustomAmount > 0
      ? parsedCustomAmount
      : undefined;

  const targetRequestedAmountKobo =
    paymentMode === "partial" && validCustomNumber !== undefined
      ? Math.round(validCustomNumber * 100)
      : Math.round(invoice.balanceDue * 100);

  const preview = useQuery(api.functions.academic.splitBilling.getInvoiceSplitPreview, {
    invoiceId: invoice.invoiceId as Id<"studentInvoices">,
    ...(paymentMode === "partial" && validCustomNumber !== undefined
      ? { requestedAmount: validCustomNumber }
      : {}),
  });

  const canPartial =
    allowPartialPayments &&
    preview?.allowPartialPayments !== false &&
    preview?.breakdown.minimumPartialPaymentKobo !== null &&
    preview?.breakdown.minimumPartialPaymentKobo !== undefined;

  const isModeB = preview?.routingMode === "mode_b_split";
  const breakdown = preview?.breakdown;
  const isQuoteLoading =
    preview === undefined ||
    (preview !== null &&
      !preview.error &&
      preview.requestedAmountKobo !== targetRequestedAmountKobo);
  const quoteUnavailable = preview === null;
  const validationError =
    paymentMode === "partial"
      ? customAmountInput.trim() === ""
        ? "Enter the amount you want to pay now."
        : !validCustomNumber
          ? "Enter a valid positive amount."
          : preview?.error ?? null
      : preview?.error ?? null;

  const hasValidQuote = Boolean(
    preview?.quote &&
      breakdown &&
      !isQuoteLoading &&
      !validationError &&
      preview.payoutReady,
  );

  const payButtonDisabled =
    disabled ||
    isPaying ||
    quoteUnavailable ||
    !hasValidQuote;

  const chargeAmountNaira = hasValidQuote && breakdown ? breakdown.grossAmountKobo / 100 : null;

  return (
    <div className="border-t border-[var(--melo-border)] px-5 py-4 space-y-4">
      {canPartial && (
        <div className="space-y-2.5">
          <div className="inline-flex rounded-lg border border-[var(--melo-border)] bg-[var(--melo-surface-subtle)] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setPaymentMode("full");
                setCustomAmountInput("");
              }}
              className={`rounded-md px-3 py-1.5 transition-colors cursor-pointer ${
                paymentMode === "full"
                  ? "bg-[var(--melo-surface)] text-[var(--melo-fg)] shadow-2xs"
                  : "text-[var(--melo-fg-muted)] hover:text-[var(--melo-fg)]"
              }`}
            >
              Pay full balance ({formatMoney(invoice.balanceDue, invoice.currency)})
            </button>
            <button
              type="button"
              onClick={() => {
                setPaymentMode("partial");
                if (!customAmountInput) {
                  const half = Math.round((invoice.balanceDue / 2) * 100) / 100;
                  const minNaira =
                    (preview?.breakdown.minimumPartialPaymentKobo ?? 100000) / 100;
                  setCustomAmountInput(String(Math.max(minNaira, half)));
                }
              }}
              className={`rounded-md px-3 py-1.5 transition-colors cursor-pointer ${
                paymentMode === "partial"
                  ? "bg-[var(--melo-surface)] text-[var(--melo-fg)] shadow-2xs"
                  : "text-[var(--melo-fg-muted)] hover:text-[var(--melo-fg)]"
              }`}
            >
              Pay custom amount
            </button>
          </div>

          {paymentMode === "partial" && (
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[var(--melo-fg-muted)]">
                Amount to pay now ({invoice.currency})
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={(preview?.breakdown.minimumPartialPaymentKobo ?? 100000) / 100}
                max={invoice.balanceDue}
                value={customAmountInput}
                onChange={(e) => setCustomAmountInput(e.target.value)}
                placeholder={`Min ${formatMoney(
                  (preview?.breakdown.minimumPartialPaymentKobo ?? 100000) / 100,
                  invoice.currency,
                )}`}
                className="w-full rounded-xl border border-[var(--melo-border)] bg-[var(--melo-surface)] px-3.5 py-2.5 text-sm font-semibold text-[var(--melo-fg)] focus:border-[var(--melo-fg)] focus:outline-none"
              />
              {preview?.breakdown.minimumPartialPaymentKobo && (
                <p className="text-[11px] text-[var(--melo-fg-muted)]">
                  Minimum partial payment:{" "}
                  {formatMoney(
                    preview.breakdown.minimumPartialPaymentKobo / 100,
                    invoice.currency,
                  )}{" "}
                  · Maximum: {formatMoney(invoice.balanceDue, invoice.currency)}
                </p>
              )}
              {validationError && (
                <p role="alert" className="text-xs font-semibold text-[var(--melo-status-error-fg)]">
                  {validationError}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Clean 2-line checkout breakdown for Mode B Split */}
      {isModeB && breakdown && !validationError && !isQuoteLoading && (
        <div className="rounded-xl border border-[var(--melo-border)] bg-[var(--melo-surface-subtle)] p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[var(--melo-fg-muted)]">
              {breakdown.isPartialPayment ? "Applied to school fees" : "School fee"}
            </span>
            <span className="font-semibold text-[var(--melo-fg)] tabular-nums">
              {formatMoney(breakdown.schoolAmountKobo / 100, invoice.currency)}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[var(--melo-fg-muted)]">
              Portal service fee
              <button
                type="button"
                aria-label="Explain portal service fee"
                aria-expanded={showInfo}
                onClick={() => setShowInfo((prev) => !prev)}
                className="inline-flex items-center justify-center rounded-full text-[var(--melo-fg-muted)] hover:text-[var(--melo-fg)] cursor-pointer"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </span>
            <span className="font-semibold text-[var(--melo-fg)] tabular-nums">
              {formatMoney(breakdown.portalServiceFeeKobo / 100, invoice.currency)}
            </span>
          </div>

          {showInfo && (
            <div className="rounded-lg border border-[var(--melo-status-info-border)] bg-[var(--melo-status-info-bg)] p-2.5 text-[11px] text-[var(--melo-status-info-fg)] space-y-1">
              {breakdown.isPartialPayment ? (
                <p>
                  For partial payments, a proportional share of the student&apos;s period portal
                  fee is included inside your installment alongside payment processing, so you can
                  pay comfortably in bits. After this payment,{" "}
                  <strong>
                    {formatMoney(breakdown.schoolAmountKobo / 100, invoice.currency)}
                  </strong>{" "}
                  is credited to your school fee invoice, leaving a remaining school fee balance of{" "}
                  <strong>
                    {formatMoney(breakdown.invoiceBalanceAfterKobo / 100, invoice.currency)}
                  </strong>
                  .
                </p>
              ) : (
                <p>
                  The Portal service fee covers online payment processing and portal access for
                  this period. Paying in full sends 100% of{" "}
                  <strong>
                    {formatMoney(breakdown.schoolAmountKobo / 100, invoice.currency)}
                  </strong>{" "}
                  directly to the school.
                </p>
              )}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-dashed border-[var(--melo-border)] pt-2 text-sm">
            <span className="font-bold text-[var(--melo-fg)]">Total to pay now</span>
            <span className="font-bold text-[var(--melo-fg)] tabular-nums">
              {formatMoney(breakdown.grossAmountKobo / 100, invoice.currency)}
            </span>
          </div>

          {breakdown.isPartialPayment && (
            <p className="text-[11px] text-[var(--melo-fg-muted)]">
              Remaining school fee balance after payment:{" "}
              <strong className="text-[var(--melo-fg)]">
                {formatMoney(breakdown.invoiceBalanceAfterKobo / 100, invoice.currency)}
              </strong>
            </p>
          )}
        </div>
      )}

      {isModeB && preview?.payoutReady === false && (
        <p className="text-xs font-medium text-[var(--melo-status-warning-fg)]">
          Online checkout is awaiting school payout bank setup. You can still use the bank transfer
          instructions above.
        </p>
      )}

      {quoteUnavailable && (
        <p className="text-xs font-medium text-[var(--melo-fg-muted)]">
          Online payment quote is unavailable for this invoice right now.
        </p>
      )}

      <button
        type="button"
        onClick={() => {
          if (!hasValidQuote || !preview?.quote) return;
          void onPayNow(invoice, {
            ...(paymentMode === "partial" && validCustomNumber !== undefined
              ? { requestedAmount: validCustomNumber }
              : {}),
            quote: preview.quote,
          });
        }}
        disabled={payButtonDisabled}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--melo-brand-primary)] py-3 text-sm font-semibold text-[var(--melo-brand-contrast)] transition-colors hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
      >
        <ExternalLink className="h-4 w-4" />
        {isPaying
          ? "Opening Paystack..."
          : isQuoteLoading
            ? "Calculating total..."
            : chargeAmountNaira !== null
              ? `Pay ${formatMoney(chargeAmountNaira, invoice.currency)} now`
              : "Online payment unavailable"}
      </button>
    </div>
  );
}
