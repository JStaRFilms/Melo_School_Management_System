"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../packages/convex/_generated/api";
import type { Id } from "../../../../packages/convex/_generated/dataModel";

const splitApi = api.functions.academic.splitBilling;

const inputCls =
  "block w-full rounded-lg border border-ui-border bg-ui-surface p-2.5 text-sm text-ui-fg focus:outline-none focus:ring-2 focus:ring-ui-accent font-medium placeholder:text-ui-fg-muted";
const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-ui-accent px-4 py-2.5 text-xs font-bold text-ui-accent-contrast shadow-xs transition-opacity enabled:hover:opacity-90 disabled:opacity-50";
const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-3.5 py-2 text-xs font-bold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-50 transition-colors";
const cardCls = "bg-ui-surface rounded-xl border border-ui-border shadow-xs p-5 sm:p-6";

function formatNgnKobo(kobo: number): string {
  const sign = kobo < 0 ? "-" : "";
  const naira = Math.abs(kobo) / 100;
  return `${sign}₦${naira.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedNgnKobo(kobo: number): string {
  if (kobo === 0) return formatNgnKobo(0);
  return kobo > 0 ? `+${formatNgnKobo(kobo)}` : formatNgnKobo(kobo);
}

export function SplitRoutingAndReceivables({
  selectedSchoolId,
  onSelectSchool,
}: {
  selectedSchoolId?: Id<"schools">;
  onSelectSchool?: (schoolId: Id<"schools">) => void;
}) {
  const summary = useQuery(splitApi.getPlatformReceivablesSummary, { limit: 50 });
  const schoolRouting = useQuery(
    splitApi.getSchoolCommercialRouting,
    selectedSchoolId ? { schoolId: selectedSchoolId } : "skip",
  );
  const selectedStatement = useQuery(
    splitApi.getSchoolReceivablesStatement,
    selectedSchoolId ? { schoolId: selectedSchoolId, providerMode: "live" } : "skip",
  );
  const updateRouting = useMutation(splitApi.updateSchoolCommercialRouting);
  const recordManualPayment = useMutation(splitApi.recordManualSchoolSaasPayment);
  const reverseManualPayment = useMutation(splitApi.reverseManualSchoolSaasPayment);

  const [routingMode, setRoutingMode] = useState<"mode_b_split" | "mode_a_direct">("mode_b_split");
  const [billingCadence, setBillingCadence] = useState<"termly" | "annually">("termly");
  const [saasFeeNaira, setSaasFeeNaira] = useState("1000");
  const [convenienceFeePercent, setConvenienceFeePercent] = useState("1");
  const [convenienceFeeCapNaira, setConvenienceFeeCapNaira] = useState("500");
  const [allowPartialPayments, setAllowPartialPayments] = useState(true);
  const [meloBankName, setMeloBankName] = useState("");
  const [meloAccountNumber, setMeloAccountNumber] = useState("");
  const [meloAccountName, setMeloAccountName] = useState("");
  const [meloBankNote, setMeloBankNote] = useState("");
  const [routingConfirm, setRoutingConfirm] = useState("");
  const [routingPending, setRoutingPending] = useState(false);
  const [routingStatus, setRoutingStatus] = useState("");

  // Manual bank-transfer clearance modal state
  const [clearingSchool, setClearingSchool] = useState<{
    schoolId: Id<"schools">;
    schoolName: string;
    suggestedKobo: number;
    billingPeriodKey: string | null;
  } | null>(null);
  const [clearAmountNaira, setClearAmountNaira] = useState("");
  const [clearReference, setClearReference] = useState("");
  const [clearNotes, setClearNotes] = useState("");
  const [clearConfirm, setClearConfirm] = useState("");
  const [clearPending, setClearPending] = useState(false);
  const [clearStatus, setClearStatus] = useState("");

  // Reversal modal state for manually cleared bank transfers
  const [reversingPayment, setReversingPayment] = useState<{
    paymentId: Id<"platformSchoolPayments">;
    schoolId: Id<"schools">;
    reference: string;
    amountKobo: number;
  } | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseConfirm, setReverseConfirm] = useState("");
  const [reversePending, setReversePending] = useState(false);
  const [reverseStatus, setReverseStatus] = useState("");
  const [reverseSuccess, setReverseSuccess] = useState<{ schoolId: Id<"schools">; message: string }>();

  const parsedClearAmountKobo = Math.round(Number(clearAmountNaira) * 100);
  const clearPreview = useQuery(
    splitApi.previewManualSchoolSaasPayment,
    clearingSchool &&
      Number.isSafeInteger(parsedClearAmountKobo) &&
      parsedClearAmountKobo > 0 &&
      clearReference.trim().length > 0
      ? {
          schoolId: clearingSchool.schoolId,
          amountKobo: parsedClearAmountKobo,
          reference: clearReference.trim(),
          billingPeriodKey: clearingSchool.billingPeriodKey ?? undefined,
          providerMode: "live",
          notes: clearNotes.trim() || undefined,
        }
      : "skip",
  );

  useEffect(() => {
    if (!schoolRouting) return;
    setRoutingMode(schoolRouting.routingMode);
    setBillingCadence(schoolRouting.billingCadence);
    setSaasFeeNaira(String(schoolRouting.saasFeePerStudentKobo / 100));
    setConvenienceFeePercent(String(schoolRouting.convenienceFeeBps / 100));
    setConvenienceFeeCapNaira(String(schoolRouting.convenienceFeeCapKobo / 100));
    setAllowPartialPayments(schoolRouting.allowPartialPayments);
    setMeloBankName(schoolRouting.meloBankDetails?.bankName ?? "");
    setMeloAccountNumber(schoolRouting.meloBankDetails?.accountNumber ?? "");
    setMeloAccountName(schoolRouting.meloBankDetails?.accountName ?? "");
    setMeloBankNote(schoolRouting.meloBankDetails?.note ?? "");
    setRoutingConfirm("");
    setRoutingStatus("");
  }, [schoolRouting]);

  async function handleSaveRouting(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSchoolId) return;
    setRoutingPending(true);
    setRoutingStatus("");
    try {
      const saasFeePerStudentKobo = Math.round(Number(saasFeeNaira) * 100);
      const convenienceFeeBps = Math.round(Number(convenienceFeePercent) * 100);
      const convenienceFeeCapKobo = Math.round(Number(convenienceFeeCapNaira) * 100);
      const hasBankDetails =
        meloBankName.trim() && meloAccountNumber.trim() && meloAccountName.trim();

      await updateRouting({
        schoolId: selectedSchoolId,
        routingMode,
        billingCadence,
        saasFeePerStudentKobo,
        convenienceFeeBps,
        convenienceFeeCapKobo,
        allowPartialPayments,
        meloBankDetails: hasBankDetails
          ? {
              bankName: meloBankName.trim(),
              accountNumber: meloAccountNumber.trim(),
              accountName: meloAccountName.trim(),
              ...(meloBankNote.trim() ? { note: meloBankNote.trim() } : {}),
            }
          : null,
        confirmation: routingConfirm,
      });
      setRoutingConfirm("");
      setRoutingStatus("Commercial routing and split pricing saved.");
    } catch (error) {
      setRoutingStatus(
        error instanceof Error ? error.message : "Failed to save routing configuration.",
      );
    } finally {
      setRoutingPending(false);
    }
  }

  async function handleClearManualPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!clearingSchool) return;
    setClearPending(true);
    setClearStatus("");
    try {
      const amountKobo = Math.round(Number(clearAmountNaira) * 100);
      await recordManualPayment({
        schoolId: clearingSchool.schoolId,
        amountKobo,
        reference: clearReference.trim(),
        billingPeriodKey: clearingSchool.billingPeriodKey ?? undefined,
        providerMode: "live",
        notes: clearNotes.trim() || undefined,
        confirmation: clearConfirm,
      });
      setClearStatus(`Cleared ${formatNgnKobo(amountKobo)} for ${clearingSchool.schoolName}.`);
      setClearingSchool(null);
      setClearAmountNaira("");
      setClearReference("");
      setClearNotes("");
      setClearConfirm("");
    } catch (error) {
      setClearStatus(
        error instanceof Error ? error.message : "Could not record manual SaaS payment.",
      );
    } finally {
      setClearPending(false);
    }
  }

  async function handleReverseManualPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!reversingPayment) return;
    setReversePending(true);
    setReverseStatus("");
    setReverseSuccess(undefined);
    try {
      await reverseManualPayment({
        schoolId: reversingPayment.schoolId,
        paymentId: reversingPayment.paymentId,
        reason: reverseReason.trim(),
        idempotencyKey: `reverse:${reversingPayment.paymentId}:${reversingPayment.reference}`,
        confirmation: reverseConfirm,
      });
      setReverseSuccess({
        schoolId: reversingPayment.schoolId,
        message: `Reversed transfer ${reversingPayment.reference} (${formatNgnKobo(reversingPayment.amountKobo)}).`,
      });
      setReversingPayment(null);
      setReverseReason("");
      setReverseConfirm("");
    } catch (error) {
      setReverseStatus(
        error instanceof Error ? error.message : "Could not reverse manual SaaS payment.",
      );
    } finally {
      setReversePending(false);
    }
  }

  return (
    <div className="space-y-6 min-w-0 text-ui-fg">
      {/* Platform-wide totals */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Expected SaaS
            </div>
            <div className="mt-1 text-base font-bold text-ui-fg tabular-nums">
              {formatNgnKobo(summary.totals.expectedSaasKobo)}
            </div>
          </div>
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Auto-Collected Splits
            </div>
            <div className="mt-1 text-base font-bold text-status-success-fg tabular-nums">
              {formatNgnKobo(summary.totals.autoCollectedSplitsKobo)}
            </div>
          </div>
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Convenience Margin
            </div>
            <div className="mt-1 text-base font-bold text-ui-accent-fg tabular-nums">
              {formatNgnKobo(summary.totals.convenienceMarginKobo)}
            </div>
          </div>
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Direct School Paid
            </div>
            <div className="mt-1 text-base font-bold text-ui-fg tabular-nums">
              {formatNgnKobo(summary.totals.directPaymentsPaidKobo)}
            </div>
          </div>
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
              Paystack Fee Variance
            </div>
            <div className="mt-1 text-base font-bold text-ui-fg tabular-nums">
              {formatSignedNgnKobo(summary.totals.paystackFeeVarianceKobo)}
            </div>
          </div>
          <div className="rounded-xl border border-dashed border-status-warning-border bg-status-warning-bg p-4 shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-status-warning-fg">
              Net Owed to Melo
            </div>
            <div className="mt-1 text-base font-bold text-status-warning-fg tabular-nums">
              {formatNgnKobo(summary.totals.netBalanceOwedKobo)}
            </div>
            {summary.totals.incompleteSchoolCount > 0 && (
              <div className="mt-0.5 text-[10px] font-medium text-status-warning-fg">
                Excludes {summary.totals.incompleteSchoolCount} school
                {summary.totals.incompleteSchoolCount === 1 ? "" : "s"} pending roster snapshot
              </div>
            )}
          </div>
        </div>
      )}

      {/* Selected school routing control (Platform-only) */}
      {selectedSchoolId && schoolRouting && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ui-fg">
                School Payment Routing &amp; Split Terms
              </h2>
              <p className="mt-0.5 text-xs text-ui-fg-muted">
                Platform-controlled only. Mode B routes parent payments through Melo&apos;s master
                Paystack account with automatic school subaccount splits. Mode A lets the school use
                their own Paystack keys or manual bank transfers while Melo tracks what they owe.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-bold">
              <span
                className={`rounded-full px-2.5 py-1 ${
                  schoolRouting.testSubaccountCode
                    ? "bg-status-success-bg text-status-success-fg border border-status-success-border"
                    : "border border-dashed border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                }`}
              >
                Test subaccount: {schoolRouting.testSubaccountCode ?? "Not linked"}
              </span>
              <span
                className={`rounded-full px-2.5 py-1 ${
                  schoolRouting.liveSubaccountCode
                    ? "bg-status-success-bg text-status-success-fg border border-status-success-border"
                    : "border border-dashed border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                }`}
              >
                Live subaccount: {schoolRouting.liveSubaccountCode ?? "Not linked"}
              </span>
            </div>
          </div>

          {schoolRouting.pendingPeriodTerms && (
            <div className="mt-3 rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning-fg">
              Scheduled for next billing period:{" "}
              <strong>
                {schoolRouting.pendingPeriodTerms.billingCadence} ·{" "}
                {formatNgnKobo(schoolRouting.pendingPeriodTerms.saasFeePerStudentKobo)}/student
              </strong>{" "}
              (current period terms remain locked while activity is in progress).
            </div>
          )}

          <form onSubmit={handleSaveRouting} className="mt-4 space-y-4 border-t border-ui-border pt-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Routing mode</span>
                <select
                  className={inputCls}
                  value={routingMode}
                  onChange={(e) =>
                    setRoutingMode(e.target.value as "mode_b_split" | "mode_a_direct")
                  }
                >
                  <option value="mode_b_split">Mode B — Melo Split (Default)</option>
                  <option value="mode_a_direct">Mode A — School Paystack / Manual</option>
                </select>
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">SaaS billing cadence</span>
                <select
                  className={inputCls}
                  value={billingCadence}
                  onChange={(e) =>
                    setBillingCadence(e.target.value as "termly" | "annually")
                  }
                >
                  <option value="termly">Termly (per term)</option>
                  <option value="annually">Annually (full session)</option>
                </select>
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Per-student SaaS fee (₦)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={inputCls}
                  value={saasFeeNaira}
                  onChange={(e) => setSaasFeeNaira(e.target.value)}
                  required
                />
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Convenience fee (%)</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step="0.05"
                  className={inputCls}
                  value={convenienceFeePercent}
                  onChange={(e) => setConvenienceFeePercent(e.target.value)}
                  required
                />
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Convenience fee cap (₦)</span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  className={inputCls}
                  value={convenienceFeeCapNaira}
                  onChange={(e) => setConvenienceFeeCapNaira(e.target.value)}
                  required
                />
              </label>

              <label className="flex items-center gap-2.5 self-end rounded-lg border border-ui-border bg-ui-surface-subtle px-3 py-2.5 text-xs font-bold text-ui-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowPartialPayments}
                  onChange={(e) => setAllowPartialPayments(e.target.checked)}
                />
                Allow proportional partial payments
              </label>
            </div>

            <fieldset className="grid gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 sm:grid-cols-2 lg:grid-cols-4">
              <legend className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted px-1">
                Melo bank transfer details (optional, shown on school statement)
              </legend>
              <input
                className={inputCls}
                placeholder="Melo bank name"
                value={meloBankName}
                onChange={(e) => setMeloBankName(e.target.value)}
              />
              <input
                className={inputCls}
                placeholder="Account number"
                value={meloAccountNumber}
                onChange={(e) => setMeloAccountNumber(e.target.value)}
              />
              <input
                className={inputCls}
                placeholder="Account name"
                value={meloAccountName}
                onChange={(e) => setMeloAccountName(e.target.value)}
              />
              <input
                className={inputCls}
                placeholder="Transfer note (optional)"
                value={meloBankNote}
                onChange={(e) => setMeloBankNote(e.target.value)}
              />
            </fieldset>

            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Type CONFIRM to save</span>
                <input
                  className={inputCls}
                  value={routingConfirm}
                  onChange={(e) => setRoutingConfirm(e.target.value)}
                  placeholder="CONFIRM"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={routingPending || routingConfirm !== "CONFIRM"}
                className={primaryBtn}
              >
                {routingPending ? "Saving…" : "Save routing & split config"}
              </button>
            </div>

            {routingStatus && (
              <p role="status" className="text-xs font-semibold text-ui-fg">
                {routingStatus}
              </p>
            )}
          </form>
        </div>
      )}

      {/* School-by-school receivables & margin table */}
      <div className={cardCls}>
        <div className="mb-4">
          <h2 className="text-base font-bold text-ui-fg">
            School-by-School SaaS Receivables &amp; Margin
          </h2>
          <p className="mt-0.5 text-xs text-ui-fg-muted">
            Live active-period obligation across Mode B (auto-split) and Mode A (direct/manual)
            schools. Offline parent payments automatically show up under Net Owed to Melo.
          </p>
        </div>

        {clearStatus && (
          <div
            role="status"
            className="mb-4 rounded-lg border border-status-success-border bg-status-success-bg px-3.5 py-2.5 text-xs font-semibold text-status-success-fg"
          >
            {clearStatus}
          </div>
        )}

        {!summary ? (
          <p className="text-sm text-ui-fg-muted">Loading receivables…</p>
        ) : summary.rows.length === 0 ? (
          <p className="text-sm text-ui-fg-muted">No active schools found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-ui-border text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  <th className="py-2.5 pr-3">School</th>
                  <th className="py-2.5 pr-3">Mode</th>
                  <th className="py-2.5 pr-3 text-right">Students</th>
                  <th className="py-2.5 pr-3 text-right">Expected SaaS</th>
                  <th className="py-2.5 pr-3 text-right">Auto-Splits</th>
                  <th className="py-2.5 pr-3 text-right">Conv. Margin</th>
                  <th className="py-2.5 pr-3 text-right">Fee Variance</th>
                  <th className="py-2.5 pr-3 text-right">Direct Paid</th>
                  <th className="py-2.5 pr-3 text-right">Net Owed</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ui-border">
                {summary.rows.map((row) => (
                  <tr key={row.schoolId} className="hover:bg-ui-surface-subtle">
                    <td className="py-3 pr-3">
                      <button
                        type="button"
                        onClick={() => onSelectSchool?.(row.schoolId)}
                        className="text-left font-bold text-ui-fg hover:text-ui-accent-fg"
                      >
                        {row.schoolName}
                      </button>
                      <div className="text-[11px] text-ui-fg-muted">
                        {row.periodLabel} · {row.billingCadence}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.routingMode === "mode_b_split"
                            ? "bg-status-info-bg text-ui-accent-fg"
                            : "border border-dashed border-ui-border bg-ui-surface-subtle text-ui-fg-muted"
                        }`}
                      >
                        {row.routingMode === "mode_b_split" ? "Mode B Split" : "Mode A Direct"}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                      {row.activeBillableStudents !== null ? (
                        row.activeBillableStudents
                      ) : (
                        <span className="text-[11px] font-medium text-status-warning-fg">Unavailable</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                      {row.expectedSaasKobo !== null ? (
                        formatNgnKobo(row.expectedSaasKobo)
                      ) : (
                        <span className="text-[11px] font-medium text-status-warning-fg">Unavailable</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right font-semibold text-status-success-fg tabular-nums">
                      {formatNgnKobo(row.autoCollectedSplitsKobo)}
                    </td>
                    <td className="py-3 pr-3 text-right font-semibold text-ui-accent-fg tabular-nums">
                      {formatNgnKobo(row.convenienceMarginKobo)}
                    </td>
                    <td className="py-3 pr-3 text-right text-ui-fg-muted tabular-nums">
                      {formatSignedNgnKobo(row.paystackFeeVarianceKobo)}
                    </td>
                    <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                      {formatNgnKobo(row.directPaymentsPaidKobo)}
                    </td>
                    <td className="py-3 pr-3 text-right font-bold text-status-warning-fg tabular-nums">
                      {row.netBalanceOwedKobo !== null ? (
                        formatNgnKobo(row.netBalanceOwedKobo)
                      ) : (
                        <span className="text-[11px] font-medium text-status-warning-fg">Unavailable</span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        className={secondaryBtn}
                        onClick={() => {
                          setClearingSchool({
                            schoolId: row.schoolId,
                            schoolName: row.schoolName,
                            suggestedKobo: row.netBalanceOwedKobo ?? 0,
                            billingPeriodKey: row.billingPeriodKey,
                          });
                          setClearAmountNaira(
                            (row.netBalanceOwedKobo ?? 0) > 0
                              ? String((row.netBalanceOwedKobo ?? 0) / 100)
                              : "",
                          );
                          setClearReference("");
                          setClearNotes("");
                          setClearConfirm("");
                          setClearStatus("");
                        }}
                      >
                        Clear transfer
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected school recent live manual bank transfers with audited reversal path */}
      {selectedSchoolId && selectedStatement && selectedStatement.recentPayments.length > 0 && (
        <div className={cardCls}>
          <div className="mb-3">
            <h2 className="text-base font-bold text-ui-fg">
              Selected School Live Direct Payments ({selectedStatement.period.periodLabel})
            </h2>
            <p className="mt-0.5 text-xs text-ui-fg-muted">
              Cleared manual bank transfers can be reversed with an audited compensating entry if
              recorded against the wrong period or amount.
            </p>
          </div>
          <div role="status">
            {reverseSuccess && reverseSuccess.schoolId === selectedSchoolId && (
              <p className="mb-3 text-xs font-semibold text-ui-fg">{reverseSuccess.message}</p>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-ui-border text-[10px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  <th className="py-2 pr-3">Reference</th>
                  <th className="py-2 pr-3">Channel</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ui-border">
                {selectedStatement.recentPayments.map((payment) => (
                  <tr key={payment._id}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-ui-fg">
                      {payment.reference}
                    </td>
                    <td className="py-2.5 pr-3 text-ui-fg-muted">
                      {payment.provider === "bank_transfer" ? "Manual bank transfer" : "Paystack"}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-ui-fg">{payment.status}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                      {formatNgnKobo(payment.amountKobo)}
                    </td>
                    <td className="py-2.5 text-right">
                      {payment.provider === "bank_transfer" && payment.status === "paid" ? (
                        <button
                          type="button"
                          className={secondaryBtn}
                          onClick={() => {
                            setReversingPayment({
                              paymentId: payment._id,
                              schoolId: selectedSchoolId,
                              reference: payment.reference,
                              amountKobo: payment.amountKobo,
                            });
                            setReverseReason("");
                            setReverseConfirm("");
                            setReverseStatus("");
                          }}
                        >
                          Reverse
                        </button>
                      ) : (
                        <span className="text-[11px] text-ui-fg-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audited "Record / Clear Manual Payment" Modal */}
      {clearingSchool && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Record manual SaaS bank transfer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--melo-scrim)] p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-ui-surface p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-ui-fg">
                  Clear Manual SaaS Transfer
                </h3>
                <p className="text-xs text-ui-fg-muted mt-0.5">
                  {clearingSchool.schoolName} · Current balance:{" "}
                  {formatNgnKobo(clearingSchool.suggestedKobo)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClearingSchool(null)}
                className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleClearManualPayment} className="space-y-3">
              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Amount received (₦)</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  className={inputCls}
                  value={clearAmountNaira}
                  onChange={(e) => setClearAmountNaira(e.target.value)}
                  required
                />
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Bank transfer reference</span>
                <input
                  className={inputCls}
                  value={clearReference}
                  onChange={(e) => setClearReference(e.target.value)}
                  placeholder="e.g. NIP-2026-0412-9921"
                  required
                />
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Audit note (optional)</span>
                <input
                  className={inputCls}
                  value={clearNotes}
                  onChange={(e) => setClearNotes(e.target.value)}
                  placeholder="Verified on Melo bank statement"
                />
              </label>

              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Type CONFIRM to clear</span>
                <input
                  className={inputCls}
                  value={clearConfirm}
                  onChange={(e) => setClearConfirm(e.target.value)}
                  placeholder="CONFIRM"
                  required
                />
              </label>

              {clearPreview && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-1 ${
                    clearPreview.conflict
                      ? "border-dotted border-status-error-border bg-status-error-bg text-status-error-fg"
                      : "border-ui-border bg-ui-surface-subtle text-ui-fg"
                  }`}
                >
                  {clearPreview.conflict ? (
                    <p className="font-semibold">{clearPreview.conflict}</p>
                  ) : clearPreview.isReplay ? (
                    <p className="font-semibold text-status-warning-fg">
                      Exact replay of an already-cleared transfer. Submitting will return the
                      existing record without double-crediting.
                    </p>
                  ) : clearPreview.currentOwedKobo === null ? (
                    <p className="font-semibold text-status-warning-fg">
                      Historical roster count is unavailable for {clearPreview.periodLabel}. You
                      can still record this transfer against {clearPreview.periodLabel}, but
                      before/after balance preview is unavailable.
                    </p>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span>Current live owed ({clearPreview.periodLabel})</span>
                        <span className="font-semibold tabular-nums">
                          {formatNgnKobo(clearPreview.currentOwedKobo)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Balance owed after clearing</span>
                        <span className="font-bold text-status-success-fg tabular-nums">
                          {formatNgnKobo(clearPreview.afterOwedKobo ?? 0)}
                        </span>
                      </div>
                      {(clearPreview.overpaymentCreditKobo ?? 0) > 0 && (
                        <div className="flex justify-between text-status-warning-fg">
                          <span>Overpayment credit</span>
                          <span className="font-semibold tabular-nums">
                            {formatNgnKobo(clearPreview.overpaymentCreditKobo!)}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {clearStatus && (
                <p role="alert" className="text-xs font-semibold text-status-error-fg">
                  {clearStatus}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setClearingSchool(null)}
                  className={secondaryBtn}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    clearPending ||
                    clearConfirm !== "CONFIRM" ||
                    Boolean(clearPreview?.conflict)
                  }
                  className={primaryBtn}
                >
                  {clearPending ? "Recording…" : "Record cleared transfer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audited "Reverse Manual SaaS Transfer" Modal */}
      {reversingPayment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reverse manual SaaS transfer"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--melo-scrim)] p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-ui-surface p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-ui-fg">
                  Reverse Manual SaaS Transfer
                </h3>
                <p className="text-xs text-ui-fg-muted mt-0.5">
                  Reference {reversingPayment.reference} ·{" "}
                  {formatNgnKobo(reversingPayment.amountKobo)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReversingPayment(null)}
                className="text-xs font-bold text-ui-fg-muted hover:text-ui-fg"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleReverseManualPayment} className="space-y-3">
              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Reason for reversal</span>
                <input
                  className={inputCls}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="e.g. Cleared against wrong billing period"
                  required
                />
              </label>
              <label className="block text-xs font-bold text-ui-fg">
                <span className="mb-1 block">Type CONFIRM to reverse</span>
                <input
                  className={inputCls}
                  value={reverseConfirm}
                  onChange={(e) => setReverseConfirm(e.target.value)}
                  placeholder="CONFIRM"
                  required
                />
              </label>

              {reverseStatus && (
                <p role="alert" className="text-xs font-semibold text-status-error-fg">
                  {reverseStatus}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReversingPayment(null)}
                  className={secondaryBtn}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    reversePending ||
                    reverseConfirm !== "CONFIRM" ||
                    reverseReason.trim().length === 0
                  }
                  className={primaryBtn}
                >
                  {reversePending ? "Reversing…" : "Reverse cleared transfer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
