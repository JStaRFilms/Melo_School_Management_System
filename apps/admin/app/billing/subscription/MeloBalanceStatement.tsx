import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatMoney } from "../utils";

const billing = api.functions.academic.splitBilling;
type Quote = NonNullable<FunctionArgs<typeof billing.initializeSchoolMeloBalancePayment>["reviewedBalance"]>;
type Verified = FunctionReturnType<typeof billing.verifySchoolMeloBalancePayment>;
const referencePattern = /^melo_[a-f0-9]{32}$/;
const returnParams = ["reference", "trxref", "melo_ref"];
const amount = (kobo: number) => formatMoney(kobo / 100, "NGN");
const modeLabel = (mode: Quote["providerMode"]) => mode === "live" ? "Live" : "Test";

export function MeloBalanceStatement({ schoolId, schoolName, checkoutViewer }: {
  schoolId: Id<"schools">; schoolName: string; checkoutViewer: Id<"users"> | null | undefined;
}) {
  const initialize = useAction(billing.initializeSchoolMeloBalancePayment);
  const verify = useAction(billing.verifySchoolMeloBalancePayment);
  const [dialog, setDialog] = useState<"review" | "transfer" | null>(null);
  const [review, setReview] = useState<{ quote: Quote; period: string }>();
  const [attempt, setAttempt] = useState<string | null>();
  const [lookupReference, setLookupReference] = useState<string | null>(null);
  const [verified, setVerified] = useState<Verified>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const storageKey = checkoutViewer ? `melo.balance:${schoolId}:${checkoutViewer}` : null;
  const lifetime = useRef<{ running: boolean; checked: Set<string> } | null>(null);
  useLayoutEffect(() => {
    const current = { running: false, checked: new Set<string>() };
    lifetime.current = current;
    return () => { lifetime.current = null; };
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    const refs = [...new Set(returnParams.flatMap(key => new URLSearchParams(window.location.search).getAll(key)))];
    const callback = refs.length === 1 && referencePattern.test(refs[0]) ? refs[0] : null;
    try {
      const saved = sessionStorage.getItem(storageKey);
      const last = sessionStorage.getItem(`${storageKey}:last`);
      setAttempt(saved ? (referencePattern.test(saved) ? saved : "unconfirmed") : null);
      setLookupReference(callback ?? (last && referencePattern.test(last) ? last : null));
    } catch { setAttempt("unconfirmed"); setLookupReference(callback); }
  }, [storageKey]);

  const reference = storageKey ? (attempt && attempt !== "unconfirmed" ? attempt : lookupReference) : null;
  const statement = useQuery(billing.getSchoolReceivablesStatement, { schoolId, ...(reference ? { paymentReference: reference } : {}) });
  const exact = statement?.exactPayment?.reference === reference ? statement.exactPayment : undefined;
  const canonicalStatus = exact?.recordedStatus;
  const terminal = canonicalStatus === "paid" || canonicalStatus === "reversed";
  const observation = verified?.reference === reference ? verified : undefined;
  const refreshing = Boolean(observation && (observation.recordedStatus === "paid" || observation.recordedStatus === "reversed") && !terminal);
  const mode = statement?.activeMode;
  const periodKey = statement?.period.billingPeriodKey;
  const period = periodKey ? statement?.period.periodLabel : "Billing period unavailable";
  const differentStatement = exact && (exact.providerMode !== mode || exact.billingPeriodKey !== periodKey);
  const pending = storageKey ? statement?.recentPayments.find(payment => payment.provider === "paystack" &&
    payment.status === "pending" && (payment.billingPeriodKey === undefined || payment.billingPeriodKey === periodKey) &&
    (payment.providerMode ?? "test") === mode &&
    payment.reference !== reference && referencePattern.test(payment.reference)) : undefined;
  const lock = Boolean(attempt || (reference && !terminal) || pending);
  const balance = statement?.balanceComplete && periodKey && !refreshing ? statement.netBalanceOwedKobo : null;
  const freshReview = review && balance === review.quote.amountKobo && review.quote.billingPeriodKey === periodKey && review.quote.providerMode === mode;
  const history = statement?.recentPayments.filter(payment => payment.status === "paid" || payment.status === "reversed") ?? [];

  const checkPayment = useCallback(async (exactReference: string) => {
    const current = lifetime.current;
    if (!current || current.running || !storageKey) return;
    current.running = true;
    setBusy(true);
    setError("");
    try {
      const result = await verify({ schoolId, reference: exactReference });
      if (lifetime.current !== current) return;
      if (result.reference !== exactReference) throw new Error("Unmatched reference");
      setVerified(result);
    } catch {
      if (lifetime.current === current) setError("Melo couldn’t confirm this payment. Check the same reference again or share it with Melo Support.");
    } finally {
      if (lifetime.current === current) { current.running = false; setBusy(false); }
    }
  }, [schoolId, storageKey, verify]);

  useEffect(() => {
    const current = lifetime.current;
    if (!current || !storageKey || !reference || !statement) return;
    if (!exact) {
      // A URL is not proof of ownership and cannot create a lock or replace a saved attempt.
      if (statement.exactPayment === null && attempt !== reference) setLookupReference(null);
      return;
    }
    try {
      sessionStorage.setItem(`${storageKey}:last`, reference);
      if (terminal && sessionStorage.getItem(storageKey) === reference) {
        sessionStorage.removeItem(storageKey);
        setLookupReference(reference);
        setAttempt(null);
      } else if (!terminal && attempt === null) {
        sessionStorage.setItem(storageKey, reference);
        setAttempt(reference);
      }
    } catch { /* Leave any previously saved lock in place. */ }

    if (!current.checked.has(reference) && !current.running && canonicalStatus !== "reversed") {
      current.checked.add(reference);
      void checkPayment(reference);
    }
    const url = new URL(window.location.href);
    for (const key of returnParams) if (url.searchParams.get(key) === reference) url.searchParams.delete(key);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [attempt, canonicalStatus, checkPayment, exact, reference, statement, storageKey, terminal]);

  useEffect(() => {
    if (!lifetime.current || !storageKey || !exact || canonicalStatus !== "paid" || observation?.recordedStatus !== "paid") return;
    const toastKey = `${storageKey}:confirmed:${exact.reference}`;
    try {
      if (sessionStorage.getItem(toastKey)) return;
      sessionStorage.setItem(toastKey, "1");
      appToast.success(exact.providerMode === "test" ? "Test payment recorded" : "Melo payment recorded");
    } catch { /* Keep the verified result inline when a one-time toast cannot be saved. */ }
  }, [canonicalStatus, exact, observation, storageKey]);

  async function startCheckout() {
    const current = lifetime.current;
    if (!current || !storageKey || !review || !freshReview || current.running || lock || attempt !== null) return;
    setError("");
    try { sessionStorage.setItem(storageKey, "unconfirmed"); }
    catch {
      setError("This browser can’t keep track of the checkout. Allow session storage or contact Melo Support.");
      return;
    }
    current.running = true;
    setBusy(true);
    setAttempt("unconfirmed");
    try {
      const checkout = await initialize({ schoolId, reviewedBalance: review.quote, returnOrigin: window.location.origin });
      if (lifetime.current !== current) return;
      if (!referencePattern.test(checkout.reference)) throw new Error("Unmatched reference");
      sessionStorage.setItem(storageKey, checkout.reference);
      setAttempt(checkout.reference);
      current.checked.add(checkout.reference);
      window.location.assign(checkout.authorizationUrl);
    } catch (cause) {
      if (lifetime.current !== current) return;
      const data = cause instanceof ConvexError ? cause.data : null;
      if (data && typeof data === "object" && !Array.isArray(data) && "code" in data &&
        (data.code === "MELO_BALANCE_CHANGED" || data.code === "MELO_CHECKOUT_UNAVAILABLE")) {
        try { sessionStorage.removeItem(storageKey); setAttempt(null); }
        catch { /* Leave checkout blocked if the saved lock could not be cleared. */ }
        setError(data.code === "MELO_BALANCE_CHANGED" ? "The balance, period or payment mode changed. Review the statement again."
          : "Paystack checkout is unavailable here. Contact Melo Support.");
      } else setError("Checkout couldn’t be confirmed. Don’t start another payment. Contact Melo Support before trying again.");
    } finally {
      if (lifetime.current === current) { current.running = false; setBusy(false); setDialog(null); }
    }
  }

  const bank = statement?.routing.meloBankDetails;
  return <>
    <WorkspaceDetail title={schoolName} description={`${!statement ? "Checking billing period…" : period} · NGN`}>
      {mode && <StatusBadge label={modeLabel(mode)} tone={mode === "test" ? "warning" : "neutral"} borderStyle={mode === "test" ? "dashed" : "solid"} />}
    </WorkspaceDetail>
    {exact && <WorkspaceDetail title="Paystack payment" rows={[["Reference", exact.reference], ["Payment mode", modeLabel(exact.providerMode)]]}>
      <p role="status" className="text-sm text-ui-fg-muted">{refreshing ? "The statement balance is still refreshing."
        : canonicalStatus === "paid" ? `${amount(exact.amountKobo)} recorded. ${exact.billingPeriodKey === null
          ? "No billing period was saved for this payment."
          : differentStatement ? "This payment belongs to a different billing period or payment mode." : "Check the statement for the current balance."}`
        : canonicalStatus === "reversed" ? "This payment was reversed."
        : busy ? "Checking this payment…" : "Melo hasn’t confirmed this payment. Check the same reference before paying again."}</p>
      {!terminal && <button type="button" className={workspaceControlClass} disabled={busy || refreshing}
        onClick={() => void checkPayment(exact.reference)}>Check this payment again</button>}
    </WorkspaceDetail>}
    <WorkspaceDetail title={exact && !terminal && !refreshing ? "Last confirmed balance" : "Balance owed to Melo"} rows={[
      ["Amount", !statement ? "Loading balance…" : balance === null ? "Unavailable" : amount(balance)],
    ]}>
      {balance === 0 && <StatusBadge label="Settled" tone="success" borderStyle="solid" />}
    </WorkspaceDetail>
    <WorkspaceDetail title="Payment options">
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {attempt === "unconfirmed" ? <p role="status">Checkout could not be confirmed. Contact Melo Support before trying another payment.</p>
        : refreshing ? <p>Wait for the statement to refresh before paying again.</p>
        : lock ? <p>Check the existing Paystack payment before starting a new one.</p>
        : !statement ? <p role="status">Checking payment options…</p>
        : balance === null ? <p>The full balance can’t be calculated yet. Check again later or contact Melo Support.</p>
        : balance === 0 ? <p>There is no balance to pay for this period.</p>
        : checkoutViewer === undefined ? <p role="status">Checking checkout access…</p>
        : !checkoutViewer ? <p>You can view this statement. Ask a school finance administrator to pay.</p>
        : mode && periodKey && period && <button type="button" className={workspacePrimaryClass} disabled={attempt !== null || busy}
          onClick={() => { setError(""); setReview({ quote: { amountKobo: balance, billingPeriodKey: periodKey, providerMode: mode }, period }); setDialog("review"); }}>
          Pay Melo balance · {amount(balance)}</button>}
      {pending && (!exact || terminal) && (!attempt || attempt === "unconfirmed") && <button type="button" className={workspaceControlClass}
        disabled={busy} onClick={() => setLookupReference(pending.reference)}>Check pending Paystack payment</button>}
      {statement && <button type="button" className={workspaceControlClass} onClick={() => setDialog("transfer")}>Bank transfer instructions</button>}
    </WorkspaceDetail>
    {statement && balance !== null && <WorkspaceDetail title="How this balance was calculated" rows={[
      ["Subscription for this period", amount(statement.expectedSaasKobo)],
      ["Covered by parent payment splits", `−${amount(statement.autoCollectedSplitsKobo + statement.overcollectedCreditKobo)}`],
      ["Paid directly to Melo", `−${amount(statement.directPaymentsPaidKobo)}`],
    ]} />}
    {statement && <WorkspaceDetail title="Recent direct payments to Melo" description="Records for this payment mode and period, plus payments with no saved period. Receipts sent to Melo Support are not tracked here."
      rows={history.map(payment => [
        `${payment.reference} · ${payment.provider === "paystack" ? "Paystack" : "Bank transfer"}`,
        `${amount(payment.amountKobo)} · ${payment.status === "paid" ? "Recorded" : "Reversed"}`,
      ])}>
      {!history.length && <p className="text-sm text-ui-fg-muted">No recorded payments in this period and mode.</p>}
    </WorkspaceDetail>}
    {dialog === "review" && review && <WorkspaceDialog title="Pay Melo balance" description="Review before leaving Melo" closeDisabled={busy} onClose={() => setDialog(null)}>
      <WorkspaceDetail title="Amount to pay to Melo" rows={[["School", schoolName], ["Billing period", review.period],
        ["Payment mode", modeLabel(review.quote.providerMode)], ["Full balance (NGN)", amount(review.quote.amountKobo)]]} />
      <p className="text-sm text-ui-fg-muted">{review.quote.providerMode === "test" ? "Test checkout only. This does not move real money or change the Live balance."
        : "This pays the school’s balance to Melo, not school fees or an issued subscription invoice."}</p>
      {!freshReview && <p role="status">The balance, period or payment mode changed. Return to the statement to review it again.</p>}
      <button type="button" disabled={!freshReview || busy || lock} className={workspacePrimaryClass} onClick={() => void startCheckout()}>
        {busy ? "Opening Paystack…" : review.quote.providerMode === "test" ? "Continue to Test checkout" : "Continue to Paystack"}</button>
    </WorkspaceDialog>}
    {dialog === "transfer" && <WorkspaceDialog title="Bank transfer to Melo" description={`${schoolName} · ${period} · NGN`} onClose={() => setDialog(null)}>
      {mode === "live" && bank ? <WorkspaceDetail title="Transfer instructions" rows={[["Bank", bank.bankName], ["Account name", bank.accountName], ["Account number", bank.accountNumber]]}>
        {bank.note && <p>{bank.note}</p>}
      </WorkspaceDetail> : <p>{mode === "test" ? "Do not send real money while viewing the Test statement." : "No bank details are available here. Ask Melo Support before transferring."}</p>}
      <WorkspaceDetail title="Share proof with Melo Support" description="After a transfer, send the bank receipt through your usual support channel. Include the school name, amount, date and transfer reference.">
        <p>Receipt status is not tracked here. The balance changes only after Melo verifies and records the transfer.</p>
      </WorkspaceDetail>
    </WorkspaceDialog>}
  </>;
}
