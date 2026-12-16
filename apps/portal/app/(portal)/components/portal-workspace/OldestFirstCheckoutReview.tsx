"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useConvex, useConvexConnectionState } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { formatMoneyMajor } from "@school/shared/format";
import { WorkspaceDialog, WorkspaceDetail, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const previewQuery = api.functions.billingOutstandingFees.previewOwnOldestFirstCheckout;
type PreviewResult = FunctionReturnType<typeof previewQuery>;

function formatEditableAmount(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

function parseAmountMinor(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const minor = Number(`${whole}${fraction.padEnd(2, "0")}`);
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function OldestFirstCheckoutReview({ invoiceId, currency, busy, onClose, onPay }: {
  invoiceId: Id<"studentInvoices">; currency: string; busy: boolean;
  onClose: () => void;
  onPay: (options: Required<Pick<FunctionArgs<typeof api.functions.billing.initializePortalOnlinePayment>, "oldestFirst">>) => Promise<void>;
}) {
  const amountInputId = useId();
  const convex = useConvex();
  const convexRef = useRef(convex);
  useEffect(() => {
    convexRef.current = convex;
  }, [convex]);
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState();
  const [paymentMode, setPaymentMode] = useState<"full" | "custom">("full");
  const [customAmount, setCustomAmount] = useState("");
  const [fullState, setFullState] = useState<{ review: PreviewResult; connection: number }>();
  const [customState, setCustomState] = useState<{ review: PreviewResult; requestedMinor: number; connection: number }>();
  const [loadingFull, setLoadingFull] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);
  const [serverError, setServerError] = useState("");
  const fullRequestSeq = useRef(0);
  const customRequestSeq = useRef(0);
  const inFlightCustom = useRef<{ invoiceId: Id<"studentInvoices">; connection: number; minor: number } | null>(null);

  const cancelCustomPreview = () => {
    customRequestSeq.current += 1;
    inFlightCustom.current = null;
    setLoadingCustom(false);
  };

  const money = (minor: number) => formatMoneyMajor(minor / 100, currency);

  const freshFull = isWebSocketConnected && fullState?.connection === connectionCount ? fullState.review : undefined;
  const totalPayableMinor = freshFull ? (freshFull.totalPayableMinor ?? freshFull.totalBeforeMinor) : null;
  const minimumPartialMinor = freshFull?.allowPartialPayments ? (freshFull.minimumPartialMinor ?? null) : null;
  const canPayCustom = Boolean(
    freshFull &&
      freshFull.allowPartialPayments &&
      minimumPartialMinor !== null &&
      totalPayableMinor !== null &&
      minimumPartialMinor < totalPayableMinor,
  );

  const fetchFullPreview = useCallback(async () => {
    if (!isWebSocketConnected) return;
    const seq = ++fullRequestSeq.current;
    setLoadingFull(true);
    setServerError("");
    try {
      const review = await convexRef.current.query(previewQuery, { invoiceId });
      if (seq !== fullRequestSeq.current) return;
      setFullState({ review, connection: connectionCount });
    } catch (cause) {
      if (seq !== fullRequestSeq.current) return;
      setFullState(undefined);
      setServerError(getUserFacingErrorMessage(cause, "Couldn’t load the current fees. Try again."));
    } finally {
      if (seq === fullRequestSeq.current) setLoadingFull(false);
    }
  }, [connectionCount, invoiceId, isWebSocketConnected]);

  const fetchCustomPreview = useCallback(async (requestedMinor: number) => {
    const pending = inFlightCustom.current;
    if (!isWebSocketConnected || (pending?.invoiceId === invoiceId && pending.connection === connectionCount && pending.minor === requestedMinor)) return;
    const seq = ++customRequestSeq.current;
    inFlightCustom.current = { invoiceId, connection: connectionCount, minor: requestedMinor };
    setLoadingCustom(true);
    setServerError("");
    try {
      const review = await convexRef.current.query(previewQuery, { invoiceId, amountMinor: requestedMinor });
      if (seq !== customRequestSeq.current) return;
      setCustomState({ review, requestedMinor, connection: connectionCount });
    } catch (cause) {
      if (seq !== customRequestSeq.current) return;
      setCustomState(undefined);
      setServerError(getUserFacingErrorMessage(cause, "Couldn’t load the current fees. Try again."));
    } finally {
      if (seq === customRequestSeq.current) {
        inFlightCustom.current = null;
        setLoadingCustom(false);
      }
    }
  }, [connectionCount, invoiceId, isWebSocketConnected]);

  // Auto-load the full unpaid balance review on open and on reconnect.
  useEffect(() => {
    if (!isWebSocketConnected) return;
    void fetchFullPreview();
  }, [fetchFullPreview, isWebSocketConnected]);

  // Validate custom amount client-side before requesting a live allocation preview.
  const trimmedCustom = customAmount.trim();
  const parsedCustomMinor = paymentMode === "custom" ? parseAmountMinor(trimmedCustom) : null;

  let clientValidationError = "";
  if (paymentMode === "custom" && freshFull && totalPayableMinor !== null) {
    if (!trimmedCustom) {
      clientValidationError = "Enter the amount you want to pay now.";
    } else if (parsedCustomMinor === null) {
      clientValidationError = "Enter an amount above zero with no more than two decimal places.";
    } else if (parsedCustomMinor > totalPayableMinor) {
      clientValidationError = `Amount cannot exceed the total unpaid balance of ${money(totalPayableMinor)}.`;
    } else if (minimumPartialMinor !== null && parsedCustomMinor < minimumPartialMinor) {
      clientValidationError = `Enter at least ${money(minimumPartialMinor)}.`;
    }
  }

  useEffect(() => {
    if (paymentMode !== "custom" || !isWebSocketConnected || !freshFull || clientValidationError || parsedCustomMinor === null) {
      customRequestSeq.current += 1;
      inFlightCustom.current = null;
      setLoadingCustom(false);
      return;
    }
    if (
      loadingCustom || serverError || (customState?.connection === connectionCount && customState.requestedMinor === parsedCustomMinor)
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchCustomPreview(parsedCustomMinor);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    clientValidationError,
    connectionCount,
    customState?.connection,
    customState?.requestedMinor,
    fetchCustomPreview,
    freshFull,
    isWebSocketConnected,
    loadingCustom,
    parsedCustomMinor,
    paymentMode,
    serverError,
  ]);

  const freshCustom =
    paymentMode === "custom" &&
    isWebSocketConnected &&
    !clientValidationError &&
    parsedCustomMinor !== null &&
    customState?.connection === connectionCount &&
    customState.requestedMinor === parsedCustomMinor
      ? customState.review
      : undefined;

  const activeReview = paymentMode === "full" ? freshFull : freshCustom;
  const checking =
    loadingFull ||
    loadingCustom ||
    (paymentMode === "custom" &&
      isWebSocketConnected &&
      Boolean(freshFull) &&
      !clientValidationError &&
      parsedCustomMinor !== null &&
      !freshCustom &&
      !serverError);
  const reviewing = busy || checking;
  const validationMessage = clientValidationError || serverError;
  const periodRowLabel = (activeReview?.coveredPeriods?.length ?? 0) > 1 ? "Periods" : "Period";
  const amountOptionClass = (selected: boolean) => `min-h-11 min-w-0 rounded-md px-2 py-1.5 text-center leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg disabled:opacity-50 ${selected ? "bg-ui-surface text-ui-fg shadow-2xs" : "text-ui-fg-muted hover:text-ui-fg"}`;

  return (
    <WorkspaceDialog title="Review how your payment will be applied" onClose={onClose} closeDisabled={busy} scrollBody>
      <div className="space-y-4">
        {!isWebSocketConnected && (
          <p role="status" className="text-sm text-ui-fg-muted">
            Reconnect to review the latest fees.
          </p>
        )}

        {isWebSocketConnected && !freshFull && loadingFull && (
          <p role="status" className="text-sm text-ui-fg-muted">
            Loading current fees…
          </p>
        )}

        {isWebSocketConnected && freshFull && totalPayableMinor !== null && canPayCustom && (
          <div className="space-y-3">
            <div
              role="group"
              aria-label="Payment amount option"
              className="grid grid-cols-2 gap-1 rounded-lg border border-ui-border bg-ui-surface-subtle p-1 text-xs font-semibold sm:w-fit sm:grid-cols-[auto_auto]"
            >
              <button
                type="button"
                aria-pressed={paymentMode === "full"}
                disabled={busy}
                onClick={() => {
                  if (paymentMode === "full") return;
                  cancelCustomPreview();
                  setPaymentMode("full");
                  setServerError("");
                }}
                className={amountOptionClass(paymentMode === "full")}
              >
                Pay full balance <span className="inline-block max-w-full [overflow-wrap:anywhere]">({money(totalPayableMinor)})</span>
              </button>
              <button
                type="button"
                aria-pressed={paymentMode === "custom"}
                disabled={busy}
                onClick={() => {
                  if (minimumPartialMinor === null || paymentMode === "custom") return;
                  setPaymentMode("custom");
                  setServerError("");
                  setCustomState(undefined);
                  const nextInput = formatEditableAmount(minimumPartialMinor);
                  setCustomAmount(nextInput);
                  void fetchCustomPreview(minimumPartialMinor);
                }}
                className={amountOptionClass(paymentMode === "custom")}
              >
                Pay custom amount
              </button>
            </div>

            {paymentMode === "custom" && (
              <form
                className="space-y-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || !isWebSocketConnected || clientValidationError || parsedCustomMinor === null) return;
                  void fetchCustomPreview(parsedCustomMinor);
                }}
              >
                <label htmlFor={amountInputId} className="block text-xs font-semibold text-ui-fg-muted">
                  Amount to pay now ({currency})
                </label>
                <input
                  id={amountInputId}
                  inputMode="decimal"
                  className={workspaceInputClass}
                  maxLength={18}
                  value={customAmount}
                  disabled={busy || !isWebSocketConnected}
                  onChange={(event) => {
                    const nextAmount = event.target.value;
                    setCustomAmount(nextAmount);
                    if (parseAmountMinor(nextAmount) !== parsedCustomMinor) {
                      cancelCustomPreview();
                      setCustomState(undefined);
                      setServerError("");
                    }
                  }}
                />
                {minimumPartialMinor !== null && (
                  <p className="text-xs text-ui-fg-muted">
                    Minimum part payment: {money(minimumPartialMinor)} · Maximum: {money(totalPayableMinor)}
                  </p>
                )}
              </form>
            )}
          </div>
        )}

        {isWebSocketConnected && validationMessage && (
          <p role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error-fg">
            {validationMessage}
          </p>
        )}

        {isWebSocketConnected && serverError && !clientValidationError && (
          <button type="button" className={workspacePrimaryClass} disabled={reviewing} onClick={() => {
            if (paymentMode === "custom" && freshFull && parsedCustomMinor !== null) {
              void fetchCustomPreview(parsedCustomMinor);
            } else {
              void fetchFullPreview();
            }
          }}>
            Retry fee breakdown
          </button>
        )}

        {isWebSocketConnected && paymentMode === "custom" && checking && !validationMessage && (
          <p role="status" className="text-sm text-ui-fg-muted">
            Updating fee breakdown…
          </p>
        )}

        {isWebSocketConnected && activeReview && !validationMessage && (
          <>
            <WorkspaceDetail
              title="Oldest unpaid fees first"
              rows={[
                [periodRowLabel, activeReview.periodLabel],
                ["To school fees", money(activeReview.amountMinor)],
                ["Checkout fees", money(activeReview.feeMinor)],
                ["Estimated checkout total", money(activeReview.grossMinor)],
                ["Balance left after this payment", money(activeReview.totalAfterMinor)],
              ]}
            />
            <WorkspaceDetail title="Fees in payment order">
              <ol className="divide-y divide-ui-border text-sm">
                {activeReview.rows.map((row) => (
                  <li key={row.invoiceId} className="space-y-1 py-2">
                    <p className="font-semibold text-ui-fg">
                      {row.invoiceNumber} · {row.termName} · {row.sessionName}
                    </p>
                    <p className="text-xs text-ui-fg-muted tabular-nums">
                      Before: {money(row.beforeMinor)} · To this bill: {money(row.appliedMinor)} · After: {money(row.afterMinor)}
                    </p>
                  </li>
                ))}
              </ol>
            </WorkspaceDetail>
            {activeReview.totalAfterMinor > 0 && (
              <p className="text-sm text-ui-fg-muted">
                Any remaining balance can be paid in a separate checkout later.
              </p>
            )}
            {activeReview.canStart ? (
              <button
                className={workspacePrimaryClass}
                type="button"
                disabled={reviewing}
                onClick={() => {
                  const validatedMinor = activeReview.requestedMinor ?? activeReview.amountMinor;
                  setFullState(undefined);
                  setCustomState(undefined);
                  void onPay({
                    oldestFirst: {
                      amountMinor: validatedMinor,
                      confirmation: activeReview.confirmation,
                    },
                  });
                }}
              >
                {busy ? "Opening checkout…" : "Confirm and continue to Paystack"}
              </button>
            ) : (
              <p className="text-sm text-ui-fg-muted">Online payment is unavailable for these fees.</p>
            )}
          </>
        )}
      </div>
    </WorkspaceDialog>
  );
}
