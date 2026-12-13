"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAction, useConvexAuth, useConvexConnectionState, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { formatMoneyMajor } from "@school/shared/format";
import { PageHeader, WorkspaceDialog, WorkspacePanel } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { PaidInFullConfetti } from "./PaidInFullConfetti";

const secondary = "inline-flex min-h-11 items-center justify-center rounded-lg border border-ui-border px-4 text-sm font-semibold text-ui-accent-fg hover:bg-ui-surface-subtle aria-disabled:opacity-50";

export function PaystackReturnClient({ reference }: { reference: string }) {
  const { session, isLoading } = useAuth();
  const convexAuth = useConvexAuth();
  const { isWebSocketConnected: connected, connectionCount } = useConvexConnectionState();
  const [initialConnection] = useState(connected ? connectionCount : null);
  const authPending = isLoading || convexAuth.isLoading;
  return <main className="min-h-screen bg-ui-surface-subtle px-4 py-8 text-ui-fg sm:px-6 sm:py-12">
    <div className="relative mx-auto max-w-xl space-y-5">
      {!reference || reference.length > 200 ? <Unavailable text="This return link doesn’t have a valid payment reference." /> :
        !authPending && session && convexAuth.isAuthenticated ? <PaymentReturn key={`${session.user.id}:${session.session.id}:${reference}`}
          reference={reference} accountId={session.user.id} connected={connected} connectionCount={connectionCount} initialConnection={initialConnection} /> :
        !connected ? <PaymentConnectionNotice /> : authPending ? <p role="status">Loading your payment…</p> : <>
          <PageHeader eyebrow="Family Portal / Payment return" title="Sign in to check your payment" />
          <Link className={secondary} href={`/sign-in?callbackUrl=${encodeURIComponent(`/payments/paystack/return?reference=${encodeURIComponent(reference)}`)}`}>Sign in</Link>
        </>}
    </div>
  </main>;
}

function Unavailable({ text }: { text: string }) {
  return <>
    <PageHeader eyebrow="Family Portal / Payment return" title="Payment not confirmed" description={text} />
    <Link className={secondary} href="/billing">Back to Billing</Link>
  </>;
}

function PaymentConnectionNotice({ refreshing = false }: { refreshing?: boolean }) {
  return <div role="status"><PageHeader eyebrow="Family Portal / Payment return"
    title={refreshing ? "Refreshing your payment" : "You’re offline"}
    description={refreshing ? "Waiting for the latest payment status from Melo." : "Reconnect to check the latest payment status and view your receipt."} /></div>;
}

function PaymentReturn({ reference, accountId, connected, connectionCount, initialConnection }: {
  reference: string; accountId: string; connected: boolean; connectionCount: number; initialConnection: number | null;
}) {
  const visit = useId();
  const payment = useQuery(api.functions.portal.getOwnPaymentReturn, connected
    ? { reference, accountId, readKey: `${visit}:${connectionCount}` } : "skip");
  const verify = useAction(api.functions.billing.verifyPortalOnlinePaymentByReference);
  const [checking, setChecking] = useState(false);
  const [receiptConnection, setReceiptConnection] = useState<number | null>(null);
  const initialRead = useRef(false);
  const inFlight = useRef(false);
  const retryFocused = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const check = useCallback(async () => {
    if (!connected || inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    try {
      await verify({ reference });
    } catch {
      // The authorized query, not the gateway reply, determines the displayed status.
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }, [connected, reference, verify]);

  useEffect(() => {
    if (!connected || payment === undefined || initialRead.current) return;
    initialRead.current = true;
    if (connectionCount === initialConnection && payment?.state === "pending") void check();
  }, [check, connected, connectionCount, initialConnection, payment]);

  useLayoutEffect(() => {
    if (resultHeading.current && retryFocused.current) {
      retryFocused.current = false;
      if (document.activeElement === document.body) resultHeading.current.focus();
    }
  }, [payment]);

  if (!connected) return <PaymentConnectionNotice />;
  if (payment === undefined) return <PaymentConnectionNotice refreshing />;
  if (!payment) return <Unavailable text="We couldn’t confirm this reference for your account. Check Billing for your payment history." />;
  const { bill, state, receipt, balanceMinor } = payment;
  const billingHref = `/billing?studentId=${encodeURIComponent(bill.studentId)}`;
  const resumeCheckout = "resumeCheckout" in payment ? payment.resumeCheckout : null;
  if (state === "pending" || state === "not_confirmed") return <PaymentCheck reference={reference} billingHref={billingHref}
    checking={checking} billName={bill.billName} invoiceNumber={bill.invoiceNumber} onCheck={() => void check()}
    resume={resumeCheckout ? { url: resumeCheckout.authorizationUrl, total: formatMoneyMajor(resumeCheckout.grossMinor / 100, bill.currency) } : undefined}
    onRetryFocus={focused => { retryFocused.current = focused; }} />;
  if (state === "verified_unapplied") return <>
    <PageHeader eyebrow="Family Portal / Payment return" title="Payment received, not yet applied"
      description="Don’t pay again. Give your school the original payment reference so they can review it." />
    <WorkspacePanel title="Original payment reference"><p className="break-all px-4 py-3 font-semibold">{reference}</p></WorkspacePanel>
    <Link className={secondary} href={billingHref}>Back to Billing</Link>
  </>;
  if (balanceMinor === null && !receipt?.allocations) return <Unavailable text="We couldn’t confirm the balance for this bill." />;

  const title = state === "paid_in_full" ? "Paid in full" : state === "reversed" ? "Payment reversed" :
    state === "refunded" ? "Payment partially refunded" : state === "unapplied" ? "Payment received" : "Payment applied";
  const description = state === "paid_in_full" ? "Your payment cleared this bill." : state === "reversed" ? "This payment no longer counts toward the bill. A reversal does not confirm a refund." :
    state === "refunded" ? "The refund changed how much of this payment counts toward the bill." :
    state === "unapplied" ? "This payment hasn’t been applied. Don’t pay again. Contact the school if you need help." :
    balanceMinor !== null && balanceMinor > 0 ? "This bill has a balance left." : "This payment is recorded in Billing.";
  const tone = state === "paid_in_full" ? "border-status-success-fg bg-status-success-bg text-status-success-fg" : "border-ui-border bg-ui-surface text-ui-fg";
  return <>
    <div aria-live="polite" className={`relative rounded-xl border p-4 sm:p-5 ${tone}`}>
      <p className="text-xs font-medium text-ui-fg-muted">{bill.test ? "Family Portal / Test payment" : "Family Portal / Payment return"}</p>
      <h1 ref={resultHeading} tabIndex={-1} className="mt-1 font-sans text-2xl font-semibold tracking-tight text-ui-fg sm:text-3xl">{title}</h1>
      <p className="mt-1 text-sm leading-relaxed text-ui-fg-muted sm:text-base">{description}</p>
      {state === "paid_in_full" && receipt && <PaidInFullConfetti key={receipt.paymentId} paymentId={receipt.paymentId} />}
    </div>
    <WorkspacePanel title={receipt?.allocations ? "This payment" : "This bill"}>
      <div className="space-y-3 px-4 py-3 sm:px-5">
        <div><p className="text-sm font-semibold">{receipt?.allocations ? reference : bill.billName}</p>
          <p className="text-sm text-ui-fg-muted">{[bill.studentName, bill.schoolName, receipt?.allocations ? null : bill.invoiceNumber].filter(Boolean).join(" · ")}</p></div>
        {state !== "unapplied" && balanceMinor !== null && <dl className="space-y-1 text-sm">
          <div className="flex justify-between gap-4"><dt>Balance on this bill</dt><dd className="font-semibold tabular-nums">{formatMoneyMajor(balanceMinor / 100, bill.currency)}</dd></div>
          {receipt && (state === "paid_in_full" || state === "applied") && <div className="flex justify-between gap-4"><dt>Payment applied to this bill</dt><dd className="tabular-nums">{formatMoneyMajor(receipt.appliedMinor / 100, bill.currency)}</dd></div>}
        </dl>}
        {state === "unapplied" && <p className="text-sm text-ui-fg-muted">No receipt is available here until this payment is applied.</p>}
      </div>
    </WorkspacePanel>
    <div className="flex flex-wrap gap-2">
      {receipt && <button className={secondary} type="button" onClick={() => setReceiptConnection(connectionCount)}>View receipt</button>}
      <Link className={secondary} href={billingHref}>Back to Billing</Link>
    </div>
    {receiptConnection === connectionCount && receipt && <WorkspaceDialog title="Payment receipt" description={bill.schoolName} onClose={() => setReceiptConnection(null)}>
      <dl className="space-y-3 text-sm">
        {!receipt.allocations && <div><dt className="text-ui-fg-muted">Bill</dt><dd>{bill.billName} · {bill.invoiceNumber}</dd></div>}
        <div><dt className="text-ui-fg-muted">Payment reference</dt><dd className="break-all">{receipt.reference}</dd></div>
        <div><dt className="text-ui-fg-muted">Applied at time of posting</dt><dd>{formatMoneyMajor(receipt.appliedMinor / 100, bill.currency)}</dd></div>
        <div><dt className="text-ui-fg-muted">Posted</dt><dd>{new Intl.DateTimeFormat("en-NG", { dateStyle: "long" }).format(receipt.postedAt)}</dd></div>
        {(state === "reversed" || state === "refunded") && <div><dt className="text-ui-fg-muted">Current status</dt><dd>{state === "reversed" ? "Reversed · Does not confirm a refund" : "Partially refunded"}</dd></div>}
      </dl>
      {receipt.allocations && <ul aria-label="Where the payment went" className="mt-4 divide-y divide-ui-border text-sm">
        {receipt.allocations.map(row => <li key={row.invoiceId} className="py-2">
          <p className="font-semibold">{row.invoiceNumber}</p>
          <p>Applied: {formatMoneyMajor(row.amountMinor / 100, bill.currency)}</p>
          {row.balanceAfterMinor !== undefined && <p>Balance after this payment: {formatMoneyMajor(row.balanceAfterMinor / 100, bill.currency)}</p>}
        </li>)}
      </ul>}
      <p className="mt-4 text-sm text-ui-fg-muted">This receipt records one payment. It is not a statement that all school fees are paid.</p>
    </WorkspaceDialog>}
  </>;
}

function PaymentCheck({ reference, billingHref, checking, billName, invoiceNumber, onCheck, onRetryFocus, resume }: {
  reference: string; billingHref: string; checking: boolean; billName: string; invoiceNumber: string;
  resume?: { url: string; total: string };
  onCheck: () => void; onRetryFocus: (focused: boolean) => void;
}) {
  return <>
    <div role="status"><PageHeader eyebrow="Family Portal / Payment return" title={checking ? "Checking your payment" : "Payment not confirmed"}
      description={checking ? "We’re checking the payment for this bill. Don’t pay again while we check." : "We couldn’t confirm this payment here. You can check the same reference again."} /></div>
    <WorkspacePanel title="This bill"><div className="space-y-2 px-4 py-3 text-sm sm:px-5">
      <p className="font-semibold">{billName} · {invoiceNumber}</p>
      <p className="text-ui-fg-muted">Payment reference <span className="break-all">{reference}</span></p>
      {resume && <p className="text-ui-fg-muted">Original checkout total: {resume.total}. If you already paid, check this reference instead of paying again.</p>}
    </div></WorkspacePanel>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={secondary} aria-disabled={checking} onClick={onCheck}
        onFocus={() => onRetryFocus(true)} onBlur={event => { if (event.relatedTarget) onRetryFocus(false); }}>Check this payment again</button>
      {resume && !checking && <a className={secondary} href={resume.url}>Resume original checkout</a>}
      <Link className={secondary} href={billingHref}>Back to Billing</Link>
    </div>
  </>;
}
