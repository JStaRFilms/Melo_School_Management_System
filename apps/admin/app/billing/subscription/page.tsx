"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";

function formatNgnKobo(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function SubscriptionPage() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const allowed = useQuery(
    api.functions.academic.rbac.hasViewerCapability,
    schoolId ? { schoolId, capability: "finance.reports.view" } : "skip",
  );
  const canViewSettlements =
    workspaceAccess?.state === "ready" &&
    workspaceAccess.effectiveCapabilities.includes("finance.settlements.view");
  const requestChoice = useMutation(
    api.functions.academic.commercial.requestContractChoice,
  );
  const startMeloPayment = useAction(
    api.functions.academic.splitBilling.initializeSchoolMeloBalancePayment,
  );
  const verifyMeloPayment = useAction(
    api.functions.academic.splitBilling.verifySchoolMeloBalancePayment,
  );

  const [message, setMessage] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payStatus, setPayStatus] = useState("");

  const data = useQuery(
    api.functions.academic.commercial.getCommercialWorkspace,
    schoolId && allowed ? { schoolId } : "skip",
  );
  const statement = useQuery(
    api.functions.academic.splitBilling.getSchoolReceivablesStatement,
    schoolId && allowed ? { schoolId } : "skip",
  );
  const group = useQuery(
    api.functions.academic.commercial.getGroupCommercialSummary,
    data?.commercialGroupId ? { groupId: data.commercialGroupId } : "skip",
  );

  // Auto-verify returning ?melo_ref= checkout from Paystack
  useEffect(() => {
    if (!schoolId || !allowed || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const meloRef = params.get("reference") ?? params.get("trxref") ?? params.get("melo_ref");
    if (!meloRef || !meloRef.startsWith("melo_")) return;
    let active = true;
    setPayStatus("Verifying your Melo balance payment…");
    void verifyMeloPayment({ schoolId, reference: meloRef })
      .then((res) => {
        if (!active) return;
        setPayStatus(
          res.status === "paid"
            ? `Payment ${res.reference} confirmed (${formatNgnKobo(res.amountKobo)}). Your Melo balance is updated.`
            : `Payment ${res.reference} status: ${res.status}.`,
        );
      })
      .catch((error) => {
        if (!active) return;
        setPayStatus(
          error instanceof Error ? error.message : "Could not verify Melo balance payment.",
        );
      });
    return () => {
      active = false;
    };
  }, [schoolId, allowed, verifyMeloPayment]);

  async function handlePayMeloBalance() {
    if (!schoolId || !statement || !statement.balanceComplete || statement.netBalanceOwedKobo <= 0) return;
    setPayBusy(true);
    setPayStatus("");
    try {
      const callbackUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/billing/subscription`
          : undefined;
      const result = await startMeloPayment({
        schoolId,
        expectedBalanceOwedKobo: statement.netBalanceOwedKobo,
        callbackUrl,
      });
      if (result.authorizationUrl && typeof window !== "undefined") {
        window.location.assign(result.authorizationUrl);
      } else {
        setPayStatus(`Checkout prepared (${result.reference}).`);
      }
    } catch (error) {
      setPayStatus(
        error instanceof Error ? error.message : "Could not initialize Melo balance checkout.",
      );
    } finally {
      setPayBusy(false);
    }
  }

  if (allowed === false) return <p role="alert">Subscription access denied.</p>;
  if (!data) return <p role="status">Loading subscription…</p>;
  const money = (value: number, currency: string) =>
    `${currency} ${(value / 100).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4">
      <nav className="flex flex-wrap gap-4 text-sm font-semibold text-indigo-700">
        <Link href="/billing" className="hover:underline">School fee invoices</Link>
        {canViewSettlements && (
          <Link href="/billing/settlements" className="hover:underline">Collection settlements</Link>
        )}
      </nav>

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Melo SaaS subscription &amp; live statement</h1>
        <p className="mt-1 text-sm text-slate-500">
          Live breakdown of your active students, amounts already auto-collected via portal split
          payments, offline/unpaid students, and any remaining balance owed to Melo.
        </p>
      </div>

      {/* Live Term / Session Statement */}
      {statement && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                {statement.period.periodLabel} ·{" "}
                {statement.routing.routingMode === "mode_b_split"
                  ? "Mode B — Auto-Split"
                  : "Mode A — Direct / Manual"}
              </div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                Live SaaS Balance Statement
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Rate: {formatNgnKobo(statement.routing.saasFeePerStudentKobo)} per active student (
                {statement.routing.billingCadence})
              </p>
            </div>
            {!statement.balanceComplete ? (
              <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-bold text-amber-800">
                Balance unavailable
              </span>
            ) : statement.netBalanceOwedKobo > 0 ? (
              <button
                type="button"
                disabled={payBusy}
                onClick={() => void handlePayMeloBalance()}
                className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {payBusy
                  ? "Opening Paystack…"
                  : `Pay Melo Balance (${formatNgnKobo(statement.netBalanceOwedKobo)})`}
              </button>
            ) : (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700">
                Settled — ₦0.00 owed
              </span>
            )}
          </div>

          {payStatus && (
            <div
              role="status"
              className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700"
            >
              {payStatus}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Billable Students
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {statement.activeBillableStudents}
              </div>
              <div className="text-[11px] text-slate-500">
                {statement.settledStudentCount} settled · {statement.partiallySettledStudentCount} partial ·{" "}
                {statement.offlineOrUnpaidStudentCount} offline/unpaid
              </div>
            </div>

            <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Expected SaaS Total
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {formatNgnKobo(statement.expectedSaasKobo)}
              </div>
              <div className="text-[11px] text-slate-500">
                {statement.activeBillableStudents} × {formatNgnKobo(statement.routing.saasFeePerStudentKobo)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                Auto-Collected Splits
              </div>
              <div className="mt-1 text-base font-bold text-emerald-800 tabular-nums">
                −{formatNgnKobo(statement.autoCollectedSplitsKobo)}
              </div>
              <div className="text-[11px] text-emerald-700/80">
                {statement.overcollectedCreditKobo > 0
                  ? `+ ${formatNgnKobo(statement.overcollectedCreditKobo)} duplicate credit`
                  : "Collected via online parent fees"}
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                Net Balance Due to Melo
              </div>
              <div className="mt-1 text-base font-bold text-amber-950 tabular-nums">
                {formatNgnKobo(statement.netBalanceOwedKobo)}
              </div>
              <div className="text-[11px] text-amber-800/80">
                Direct paid: {formatNgnKobo(statement.directPaymentsPaidKobo)}
              </div>
            </div>
          </div>

          {statement.routing.meloBankDetails && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 text-xs text-indigo-950 space-y-1">
              <div className="font-bold uppercase tracking-wider text-[10px] text-indigo-700">
                Direct Bank Transfer to Melo
              </div>
              <p>
                <strong>{statement.routing.meloBankDetails.bankName}</strong> · Account{" "}
                <strong className="font-mono">{statement.routing.meloBankDetails.accountNumber}</strong> ·{" "}
                {statement.routing.meloBankDetails.accountName}
              </p>
              {statement.routing.meloBankDetails.note && (
                <p className="text-indigo-800/80">{statement.routing.meloBankDetails.note}</p>
              )}
              <p className="text-[11px] text-indigo-700/80">
                Send your transfer receipt to Melo support so Platform operations can clear your balance.
              </p>
            </div>
          )}

          {statement.recentPayments.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Recent Direct Payments to Melo
              </h3>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                {statement.recentPayments.map((p) => (
                  <div
                    key={p._id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900 font-mono">{p.reference}</span> ·{" "}
                      <span className="text-slate-500">
                        {p.provider === "bank_transfer" ? "Bank transfer (cleared)" : "Paystack"}
                      </span>
                      {p.notes && <span className="text-slate-400"> · {p.notes}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 tabular-nums">
                        {formatNgnKobo(p.amountKobo)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          p.status === "paid"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {data.canRequestContract && (
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Request a configured catalog option</h2>
          <p className="text-xs text-slate-500">
            This records a proprietor request only. It creates no contract,
            entitlement, invoice or payment.
          </p>
          <form
            className="grid gap-2 sm:grid-cols-2"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              try {
                await requestChoice({
                  schoolId: schoolId!,
                  rateVersionId: String(
                    form.get("rateVersionId"),
                  ) as Id<"commercialRateVersions">,
                  requestedCadence:
                    form.get("cadence") === "annually" ? "annually" : "termly",
                  requestedStart: Date.parse(String(form.get("start"))),
                  reason: String(form.get("reason")),
                  confirmation: String(form.get("confirmation")),
                });
                setMessage(
                  "Request recorded; no commercial activation occurred.",
                );
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : "Request failed; values retained.",
                );
              }
            }}
          >
            <label>
              Published option
              <select
                className="block w-full border p-2"
                name="rateVersionId"
                required
              >
                <option value="">Select</option>
                {data.rates.map((rate) => (
                  <option key={rate._id} value={rate._id}>
                    {rate.name} v{rate.version} · {rate.rate.cadence}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Cadence
              <select className="block w-full border p-2" name="cadence">
                <option value="termly">Termly</option>
                <option value="annually">Annual upfront</option>
              </select>
            </label>
            <label>
              Requested UTC start
              <input
                className="block w-full border p-2"
                name="start"
                type="date"
                required
              />
            </label>
            <label>
              Reason
              <input
                className="block w-full border p-2"
                name="reason"
                minLength={8}
                maxLength={240}
                required
              />
            </label>
            <label>
              Type REQUEST
              <input
                className="block w-full border p-2"
                name="confirmation"
                pattern="REQUEST"
                required
              />
            </label>
            <button className="border p-2">Record request</button>
          </form>
          <p role="status">{message}</p>
          {data.choices.map((choice) => (
            <p key={choice._id}>
              Requested{" "}
              {new Date(choice.requestedStart).toISOString().slice(0, 10)} ·{" "}
              {choice.requestedCadence} · pending Platform contract review.
            </p>
          ))}
        </section>
      )}
      <section>
        <h2 className="font-semibold">Contracts</h2>
        {!data.contracts.length && (
          <p>
            No versioned contract configured. Contact your commercial
            administrator.
          </p>
        )}
        {data.legacy && (
          <p>
            Legacy subscription: {data.legacy.status}. Historical price snapshot
            unavailable; current catalog is not substituted.
          </p>
        )}
        {data.contracts.map((c) => (
          <article className="my-3 border-b pb-3" key={c._id}>
            <h3>
              {c.code} v{c.version} — {c.state}
            </h3>
            <p>
              {new Date(c.effectiveFrom).toISOString().slice(0, 10)} to{" "}
              {new Date(c.effectiveTo).toISOString().slice(0, 10)} (end
              exclusive)
            </p>
            <p>
              {c.rate.currency} {c.rate.perStudentMinor} minor units / active
              student / {c.rate.cadence}; minimum {c.rate.minimumMinor};
              discount {c.rate.discountBps} bps; proration {c.rate.proration};
              setup {c.rate.setupMinor} ({c.setupHandling}).
            </p>
            {c.rate.bands.map((b) => (
              <p key={b.fromStudents}>
                From {b.fromStudents} students: {b.perStudentMinor} minor units
                per student (whole-roster band).
              </p>
            ))}
            {c.overrideReason && <p>Override: {c.overrideReason}</p>}
          </article>
        ))}
      </section>
      <section>
        <h2 className="font-semibold">Issued subscription invoices</h2>
        {!data.invoices.length && <p>No subscription invoices issued.</p>}
        {data.invoices.map((i) => {
          const correction = data.corrections
            .filter((row) => row.invoiceId === i._id)
            .reduce((sum, row) => sum + row.amountMinor, 0);
          return (
            <article className="my-3 border-b pb-3" key={i._id}>
              <h3>
                {i.periodLabel} — {i.status}
              </h3>
              <p>
                {i.rate.currency === "NGN"
                  ? money(i.totalMinor, i.rate.currency)
                  : `${i.rate.currency} ${i.totalMinor} minor units`}{" "}
                · SaaS only
              </p>
              <p>
                {i.studentCount} billable; {i.excludedCount} excluded. Snapshot
                taken {new Date(i.createdAt).toISOString()}. Proration{" "}
                {i.prorationNumerator}/{i.prorationDenominator}.
              </p>
              <p>
                Recurring {i.proratedMinor}, discount −{i.discountMinor}, setup{" "}
                {i.setupMinor} (minor units). No additional fee added.
              </p>
              <p>
                Append-only corrections {correction} minor units; effective
                recorded amount {i.totalMinor + correction}. Corrections do not
                move money.
              </p>
            </article>
          );
        })}
        <p className="text-xs text-slate-500">
          Billable policy: explicitly active, nonarchived students with
          same-school nonarchived student users, unique by user. Unclassified,
          departed, archived and duplicate records excluded.
        </p>
      </section>
      {data.commercialGroupId && !group && (
        <p role="status">Loading authorized group subscription totals…</p>
      )}
      {group && (
        <section>
          <h2 className="font-semibold">
            Authorized group subscription totals
          </h2>
          <p>{group.basis}</p>
          {Object.entries(group.currencies).map(([currency, total]) => (
            <p key={currency}>
              {currency}: original {total.originalMinor}; corrections{" "}
              {total.correctionsMinor}; effective {total.effectiveMinor} minor
              units across {total.invoiceCount} invoices.
            </p>
          ))}
        </section>
      )}
      {data.truncated && (
        <p role="alert">
          Recent 100 records only; no complete or group total is shown.
        </p>
      )}
      <section>
        <h2 className="font-semibold">Payment and mandate status</h2>
        <p>
          Merchant connection: {data.gates.merchantConnection}. Recurring
          mandate: {data.gates.recurringMandate}. {data.gates.reason}
        </p>
        {!data.mandates.length && <p>No recorded mandate.</p>}
        {data.mandates.map((m) => (
          <p key={m.id}>
            Historical mandate: {m.recordedStatus}; consent{" "}
            {m.consentRecorded ? "recorded" : "not recorded"}. Activation
            unavailable; a stored status is not provider authorization proof.
          </p>
        ))}
        <button disabled>Purchase / enable recurring unavailable</button>
      </section>
    </main>
  );
}
