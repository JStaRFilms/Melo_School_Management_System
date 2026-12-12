import { useEffect, useRef, useState } from "react";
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
const amount = (kobo: number) => formatMoney(kobo / 100, "NGN");
const modeLabel = (mode: Quote["providerMode"]) => mode === "live" ? "Live" : "Test";

export function MeloBalanceStatement({ schoolId, schoolName, checkoutViewer }: {
  schoolId: Id<"schools">; schoolName: string; checkoutViewer: Id<"users"> | null | undefined;
}) {
  const statement = useQuery(billing.getSchoolReceivablesStatement, { schoolId });
  const initialize = useAction(billing.initializeSchoolMeloBalancePayment);
  const verify = useAction(billing.verifySchoolMeloBalancePayment);
  const [dialog, setDialog] = useState<"review" | "transfer" | null>(null);
  const [review, setReview] = useState<{ quote: Quote; period: string }>();
  const [localAttempt, setLocalAttempt] = useState<string | null>();
  const [result, setResult] = useState<Verified>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const autoChecked = useRef<string>();
  const storageKey = checkoutViewer ? `melo.balance:${schoolId}:${checkoutViewer}` : null;

  useEffect(() => {
    if (!storageKey) return;
    const params = new URLSearchParams(window.location.search);
    const refs = [...new Set(["reference", "trxref", "melo_ref"].flatMap(key => params.getAll(key)))];
    const returnRef = refs.length === 1 && referencePattern.test(refs[0]) ? refs[0] : null;
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) setLocalAttempt(referencePattern.test(saved) ? saved : "unconfirmed");
      else if (returnRef) { sessionStorage.setItem(storageKey, returnRef); setLocalAttempt(returnRef); }
      else setLocalAttempt(refs.length ? "unconfirmed" : null);
    } catch { setLocalAttempt(returnRef ?? "unconfirmed"); }
  }, [storageKey]);

  const mode = statement?.activeMode;
  const periodKey = statement?.period.billingPeriodKey;
  const period = periodKey ? statement?.period.periodLabel : "Billing period unavailable";
  const pending = checkoutViewer ? statement?.recentPayments.find(payment => payment.provider === "paystack" && payment.status === "pending" &&
    payment.reference !== result?.reference) : undefined;
  const reference = localAttempt === "unconfirmed" ? null : localAttempt ?? pending?.reference;
  const checked = result && result.reference === reference ? result : undefined;
  const shownResult = reference ? checked : result;
  const confirmed = checked?.status === "paid";
  const scopeMatches = checked?.providerMode === mode && checked?.billingPeriodKey === periodKey;
  const differentStatement = shownResult && mode && (shownResult.providerMode !== mode || shownResult.billingPeriodKey !== periodKey);
  const refreshing = confirmed && (!statement || (scopeMatches && !statement.recentPayments.some(payment =>
    payment.reference === reference && (payment.status === "paid" || payment.status === "reversed"))));
  const lock = Boolean(reference || localAttempt === "unconfirmed");
  const available = statement?.balanceComplete === true && Boolean(periodKey);
  const balance = available && !refreshing ? statement.netBalanceOwedKobo : null;
  const freshReview = review && balance === review.quote.amountKobo && review.quote.billingPeriodKey === periodKey && review.quote.providerMode === mode;
  const history = statement?.recentPayments.filter(payment => payment.status === "paid" || payment.status === "reversed") ?? [];

  async function checkPayment(exactReference: string) {
    if (running.current || !storageKey) return;
    running.current = true;
    setBusy(true);
    setError("");
    setLocalAttempt(exactReference);
    try { sessionStorage.setItem(storageKey, exactReference); } catch { /* Still verify the exact reference. */ }
    try {
      const verified = await verify({ schoolId, reference: exactReference });
      if (verified.reference !== exactReference) throw new Error("Unmatched reference");
      setResult(verified);
      if (verified.status === "paid") {
        const toastKey = `${storageKey}:confirmed:${exactReference}`;
        try {
          if (!sessionStorage.getItem(toastKey)) {
            sessionStorage.setItem(toastKey, "1");
            appToast.success(verified.providerMode === "test" ? "Test payment recorded" : "Melo payment recorded");
          }
        } catch { /* Keep the verified result inline when a one-time toast cannot be saved. */ }
      }
    } catch { setError("Melo couldn’t confirm this payment. Check the same reference again or share it with Melo Support."); }
    finally { running.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (!storageKey || !localAttempt || localAttempt === "unconfirmed" || autoChecked.current === localAttempt || running.current) return;
    autoChecked.current = localAttempt;
    void checkPayment(localAttempt);
    // Auto-check only a returning or saved reference, never on a statement refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, localAttempt]);

  useEffect(() => {
    if (!storageKey || !checked || (!confirmed && checked.status !== "reversed") || refreshing) return;
    try {
      if (sessionStorage.getItem(storageKey) === checked.reference) sessionStorage.removeItem(storageKey);
    } catch { /* Keep the result inline. */ }
    const url = new URL(window.location.href);
    for (const key of ["reference", "trxref", "melo_ref"]) if (url.searchParams.get(key) === checked.reference) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
    setLocalAttempt(null);
  }, [storageKey, checked, confirmed, refreshing]);

  async function startCheckout() {
    if (!storageKey || !review || !freshReview || running.current || lock || localAttempt !== null) return;
    running.current = true;
    setBusy(true);
    setError("");
    try { sessionStorage.setItem(storageKey, "unconfirmed"); }
    catch {
      setError("This browser can’t keep track of the checkout. Allow session storage or contact Melo Support.");
      running.current = false;
      setBusy(false);
      return;
    }
    setLocalAttempt("unconfirmed");
    try {
      const checkout = await initialize({ schoolId, reviewedBalance: review.quote, returnOrigin: window.location.origin });
      if (!referencePattern.test(checkout.reference)) throw new Error("Unmatched reference");
      setLocalAttempt(checkout.reference);
      autoChecked.current = checkout.reference;
      sessionStorage.setItem(storageKey, checkout.reference);
      window.location.assign(checkout.authorizationUrl);
    } catch (cause) {
      const data = cause instanceof ConvexError ? cause.data : null;
      if (data && typeof data === "object" && !Array.isArray(data) && "code" in data &&
        (data.code === "MELO_BALANCE_CHANGED" || data.code === "MELO_CHECKOUT_UNAVAILABLE")) {
        try { sessionStorage.removeItem(storageKey); setLocalAttempt(null); }
        catch { /* Leave checkout blocked if the saved lock could not be cleared. */ }
        setError(data.code === "MELO_BALANCE_CHANGED" ? "The balance, period or payment mode changed. Review the statement again."
          : "Paystack checkout is unavailable here. Contact Melo Support.");
      } else setError("Checkout couldn’t be confirmed. Don’t start another payment. Contact Melo Support before trying again.");
    } finally { running.current = false; setBusy(false); setDialog(null); }
  }

  const bank = statement?.routing.meloBankDetails;
  return <>
    <WorkspaceDetail title={schoolName} description={`${!statement ? "Checking billing period…" : period} · NGN`}>
      {mode && <StatusBadge label={modeLabel(mode)} tone={mode === "test" ? "warning" : "neutral"} borderStyle={mode === "test" ? "dashed" : "solid"} />}
    </WorkspaceDetail>
    {(reference || shownResult) && <WorkspaceDetail title="Paystack payment" rows={[
      ["Reference", reference ?? shownResult?.reference],
      ...(shownResult ? [["Payment mode", modeLabel(shownResult.providerMode)]] as [string, string][] : []),
    ]}>
      <p role="status" className="text-sm text-ui-fg-muted">{busy ? "Checking this payment…" : refreshing && shownResult ? `${amount(shownResult.amountKobo)} recorded. The statement balance is still refreshing.`
        : shownResult?.status === "paid" ? `${amount(shownResult.amountKobo)} recorded. ${differentStatement
          ? "This payment belongs to a different billing period or payment mode." : "Check the statement for the current balance."}`
        : shownResult?.status === "reversed" ? "This payment was reversed."
        : "Melo hasn’t confirmed this payment. Check the same reference before paying again."}</p>
      {reference && !confirmed && checkoutViewer && <button type="button" className={workspaceControlClass} disabled={busy}
        onClick={() => void checkPayment(reference)}>Check this payment again</button>}
    </WorkspaceDetail>}
    <WorkspaceDetail title={reference && !confirmed ? "Last confirmed balance" : "Balance owed to Melo"} rows={[
      ["Amount", !statement ? "Loading balance…" : balance === null ? "Unavailable" : amount(balance)],
    ]}>
      {balance === 0 && <StatusBadge label="Settled" tone="success" borderStyle="solid" />}
    </WorkspaceDetail>
    <WorkspaceDetail title="Payment options">
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {localAttempt === "unconfirmed" ? <p role="status">Checkout could not be confirmed. Contact Melo Support before trying another payment.</p>
        : refreshing ? <p>Wait for the statement to refresh before paying again.</p>
        : lock ? <p>Check the existing Paystack payment before starting a new one.</p>
        : !statement ? <p role="status">Checking payment options…</p>
        : balance === null ? <p>The full balance can’t be calculated yet. Check again later or contact Melo Support.</p>
        : balance === 0 ? <p>There is no balance to pay for this period.</p>
        : checkoutViewer === undefined ? <p role="status">Checking checkout access…</p>
        : !checkoutViewer ? <p>You can view this statement. Ask a school finance administrator to pay.</p>
        : mode && periodKey && period && <button type="button" className={workspacePrimaryClass} disabled={localAttempt !== null}
          onClick={() => { setError(""); setReview({ quote: { amountKobo: balance, billingPeriodKey: periodKey, providerMode: mode }, period }); setDialog("review"); }}>
          Pay Melo balance · {amount(balance)}</button>}
      {statement && <button type="button" className={workspaceControlClass} onClick={() => setDialog("transfer")}>Bank transfer instructions</button>}
    </WorkspaceDetail>
    {statement && balance !== null && <WorkspaceDetail title="How this balance was calculated" rows={[
      ["Subscription for this period", amount(statement.expectedSaasKobo)],
      ["Covered by parent payment splits", `−${amount(statement.autoCollectedSplitsKobo + statement.overcollectedCreditKobo)}`],
      ["Paid directly to Melo", `−${amount(statement.directPaymentsPaidKobo)}`],
    ]} />}
    {statement && <WorkspaceDetail title="Recent direct payments to Melo" description="Records for the displayed period and payment mode. Receipts sent to Melo Support are not tracked here."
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
