"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor } from "../utils";
import { OneOffBillDraft } from "./OneOffBillDraft";
import { type Bill, type BillPreview, type Recipient, matchesBill, sameRecipients } from "./one-off-bill";

const bills = api.functions.billingClassBills;
const money = (minor: number) => formatBillingMinor(minor, "NGN");
const formatDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "UTC" });
const detailsClass = "grid gap-1 rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm";

export type OneOffBillScope = Pick<Bill, "schoolId" | "classId" | "sessionId" | "termId"> & {
  className: string;
  sessionName: string;
  termName: string;
};

type Review = { bill: Bill; preview: BillPreview; recipients: Recipient[]; bankLabel: string; all: boolean };
type Issue = Bill & { idempotencyKey: string };

export function OneOffBillDialog({ scope, onClose, invoicesHref, onViewInvoices, connected }: {
  scope: OneOffBillScope;
  onClose: () => void;
  invoicesHref: string;
  onViewInvoices?: () => void;
  connected: boolean;
}) {
  const { schoolId, classId, sessionId, termId, className, sessionName, termName } = scope;
  const billScope = { schoolId, classId, sessionId, termId };
  const client = useConvex();
  const issueBills = useMutation(bills.issueAdHocClassBill);
  const [review, setReview] = useState<Review>();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<Issue>();
  const [issued, setIssued] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const reviewHeading = useRef<HTMLParagraphElement>(null);

  const checking = usePaginatedQuery(bills.listAdHocBillRecipients, retry || issued ? "skip" : billScope, { initialNumItems: 25 });
  const accounts = useQuery(api.functions.academic.bankAccounts.listBankAccounts, retry || issued ? "skip" : { schoolId })
    ?.filter(account => account.status === "active" && account.currency === "NGN");
  const roster = [...checking.results].sort((a, b) => a.name.localeCompare(b.name) || a.admissionNumber.localeCompare(b.admissionNumber));
  const complete = checking.status === "Exhausted";
  const conflict = review && !matchesBill(review.bill, review.preview);
  const rosterChanged = review && (!review.bill.studentIds.every(id => roster.some(row => row.studentId === id)) ||
    (review.all && (!complete || !sameRecipients(review.bill.studentIds, roster.map(row => row.studentId)))));
  const accountChanged = review?.bill.bankAccountId && !accounts?.some(account => account._id === review.bill.bankAccountId);
  const canIssue = review && !conflict && !rosterChanged && !accountChanged && confirmed;
  const phase = issued ? "issued" : retry ? "uncertain" : review ? conflict || rosterChanged || accountChanged ? "blocked" : "review" : "draft";
  useEffect(() => {
    if (phase !== "draft") reviewHeading.current?.focus();
  }, [phase]);

  async function previewBill(values: Omit<Bill, keyof typeof billScope>, all: boolean) {
    if (!connected || pending.current) return;
    const bill = { ...billScope, ...values };
    const recipients = roster.filter(row => bill.studentIds.includes(row.studentId));
    if (!sameRecipients(bill.studentIds, recipients.map(row => row.studentId))) return;
    const account = accounts?.find(item => item._id === bill.bankAccountId);
    if (bill.bankAccountId && !account) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setConfirmed(false);
    try {
      const preview = await client.query(bills.previewAdHocClassBill, bill);
      setReview({ bill, preview, recipients, all, bankLabel: account ? `${account.label || account.bankName} · ${account.accountNumber}`
        : "School default at issuance, if available" });
    } catch (error) {
      setError(getUserFacingErrorMessage(error, "We couldn’t review this bill. Try again."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function issue() {
    if (!connected || pending.current || !review || (!retry && !canIssue)) return;
    const request = retry ?? { ...review.bill, idempotencyKey: crypto.randomUUID() };
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await issueBills(request);
      if (result.length !== request.studentIds.length) {
        setRetry(request);
        return;
      }
      setIssued(true);
      setRetry(undefined);
    } catch (error) {
      if (!retry && error instanceof ConvexError) {
        setReview(undefined);
        setConfirmed(false);
        setError(`No bills issued. ${getUserFacingErrorMessage(error, "Review the bill and try again.")}`);
      } else {
        setRetry(request);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const count = review?.bill.studentIds.length ?? 0;
  const title = { draft: "Create one-off bill", review: "Review one-off bill", blocked: "Review the selected students",
    uncertain: "Issuance not confirmed", issued: count === 1 ? "One-off bill issued" : "One-off bills issued" }[phase];
  return <WorkspaceDialog title={title} description={`${className} · ${termName} · ${sessionName} · NGN`} onClose={onClose} closeDisabled={busy || phase === "uncertain"}>
    {!connected && !issued && <p role="status" className="mb-2 text-sm text-ui-fg-muted">Not connected. Reconnect to continue.</p>}
    {error && <p role="alert" className="mb-2 rounded-lg border border-ui-border p-2 text-sm font-bold text-status-error-fg">{error}</p>}
    <div hidden={phase !== "draft"}>
      <OneOffBillDraft className={className} roster={roster} complete={complete} rosterLoading={checking.status === "LoadingFirstPage" || checking.status === "LoadingMore"}
        accounts={accounts} busy={busy} onPreview={previewBill} canPreview={connected}
        loadMore={checking.status === "CanLoadMore" ? () => checking.loadMore(25) : undefined} />
    </div>
    {review && <div className="grid min-w-0 gap-3">
      {phase === "blocked" ? <>
        <p ref={reviewHeading} tabIndex={-1} role="alert" className="rounded-lg border border-ui-border p-3 text-sm font-bold text-status-error-fg">No bills issued. {accountChanged
          ? "The selected bank account is no longer available. Choose an account and review again."
          : conflict && review.preview.conflictCount > 0 ? "Some students are no longer enrolled in this class for this session. Update your selection and review again."
          : "We couldn’t match the reviewed bill to this selection. Check the selection and review again."}</p>
        <p className="text-sm">{count} selected{review.preview.conflictCount > 0 && ` · ${review.preview.count} eligible · ${review.preview.conflictCount} with enrollment conflicts`}</p>
        <ul className="max-h-44 overflow-y-auto rounded-lg border border-ui-border px-3 text-sm">
          {review.recipients.map(row => <li key={row.studentId} className="break-words py-1">{row.name} · {row.admissionNumber}
            {review.preview.rows.some(result => result.studentId === row.studentId && result.conflict) && <strong className="ml-1 text-status-error-fg">Not enrolled</strong>}</li>)}
        </ul>
      </> : phase === "uncertain" ? <>
        <p ref={reviewHeading} tabIndex={-1} role="alert" className="rounded-lg border border-ui-border p-3 text-sm font-bold text-status-warning-fg">We couldn’t confirm whether the bills were issued. Don’t create another batch. Retry this same request or check the class invoices first.</p>
        <p className={detailsClass}>{count} {count === 1 ? "student" : "students"} · {money(review.preview.totalMinor)} requested</p>
      </> : <>
        <div className={detailsClass}>
          <p ref={reviewHeading} tabIndex={-1} role={issued ? "status" : undefined} className="font-extrabold">{issued ? `${count} ${count === 1 ? "bill" : "bills"} issued` : "Total to issue"}</p>
          <p className="text-lg font-extrabold tabular-nums">{money(review.preview.totalMinor)}</p>
          <p className="text-xs text-ui-fg-muted">{issued ? "No payment recorded." : `${count} ${count === 1 ? "student" : "students"}`}</p>
        </div>
        {!issued && <section aria-label="Students receiving this bill" className="grid gap-1">
          <h3 className="text-sm font-extrabold">Students receiving this bill</h3>
          <ul className="max-h-40 divide-y divide-ui-border overflow-y-auto rounded-lg border border-ui-border px-3 text-sm">
            {review.recipients.map(row => <li className="break-words py-1.5" key={row.studentId}>{row.name} <span className="text-ui-fg-muted">· {row.admissionNumber}</span></li>)}
          </ul>
        </section>}
        <dl className={`${detailsClass} break-words`}>
          <div><dt className="inline font-bold">Bill: </dt><dd className="inline">{review.preview.name}</dd></div>
          <div><dt className="inline font-bold">Due: </dt><dd className="inline">{formatDate.format(review.bill.dueDate)}</dd></div>
          {!issued && <div><dt className="inline font-bold">Bank transfers: </dt><dd className="inline">{review.bankLabel}</dd></div>}
          {review.bill.lineItems.map((item, index) => <div key={index}><dt className="inline">{item.label}: </dt><dd className="inline tabular-nums">{money(item.amountMinor)}</dd></div>)}
          <div className="font-extrabold"><dt className="inline">Amount per student: </dt><dd className="inline tabular-nums">{money(review.preview.amountMinor)}</dd></div>
        </dl>
        {!issued && <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />I checked the students and amounts. This creates bills. It does not record a payment.
        </label>}
      </>}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        {(phase === "review" || phase === "blocked") && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => {
          setReview(undefined);
          setConfirmed(false);
        }}>{phase === "blocked" ? "Back to selection" : "Back to draft"}</button>}
        {phase === "uncertain" && <Link className={workspaceControlClass} href={invoicesHref} target="_blank" rel="noopener noreferrer">Check class invoices (new tab)</Link>}
        {(phase === "review" || phase === "uncertain") && <button type="button" className={workspacePrimaryClass} disabled={busy || !connected || (phase === "review" && !canIssue)} onClick={() => void issue()}>
          {busy ? "Issuing bills…" : phase === "uncertain" ? "Retry same request" : `Issue ${count} ${count === 1 ? "bill" : "bills"}`}
        </button>}
        {issued && (onViewInvoices ? <button type="button" className={workspacePrimaryClass} onClick={onViewInvoices}>View class invoices</button>
          : <Link className={workspacePrimaryClass} href={invoicesHref}>View class invoices</Link>)}
      </footer>
    </div>}
  </WorkspaceDialog>;
}
