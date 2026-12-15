"use client";

import { useEffect, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { parseWallClockInTimezone } from "@/commsSchedule";
import { formatBillingMinor, formatMoney } from "../utils";
import { BankAccountSelection } from "./BankAccountSelection";
import { billingDate } from "./BillingRecordDetails";

const arrears = api.functions.billingClassBills;
type Request = FunctionArgs<typeof arrears.previewDocumentedArrears>;
type ReviewTarget = { scope: Pick<Request, "schoolId" | "studentId" | "sessionId" | "termId">; student: string; period: string };

export function SelectDocumentedArrears({ schoolId }: { schoolId: Request["schoolId"] }) {
  const [search, setSearch] = useState("");
  const [settledSearch, setSettledSearch] = useState("");
  const [student, setStudent] = useState<FunctionReturnType<typeof arrears.getDocumentedArrearsOptions>["students"][number]>();
  const [sessionId, setSessionId] = useState("");
  const [termId, setTermId] = useState("");
  const [target, setTarget] = useState<ReviewTarget>();
  const needle = search.trim();
  const searching = !target && !student && needle.length >= 2;
  useEffect(() => {
    if (!searching) return;
    const timer = setTimeout(() => setSettledSearch(needle), 200);
    return () => clearTimeout(timer);
  }, [needle, searching]);
  const options = useQuery(arrears.getDocumentedArrearsOptions, target ? "skip" : { schoolId });
  const results = useQuery(arrears.getDocumentedArrearsOptions, searching && needle === settledSearch ? { schoolId, search: needle, includePeriods: false } : "skip");
  const session = options?.sessions.find(row => row.id === sessionId);
  const term = session?.terms.find(row => row.id === termId);

  if (target) return <DocumentedArrearsReview {...target} />;
  return <form className="space-y-3" onSubmit={event => {
    event.preventDefault();
    if (!student || !session || !term) return;
    setTarget({ scope: { schoolId, studentId: student.id, sessionId: session.id, termId: term.id },
      student: student.name, period: `${term.name} · ${session.name}` });
  }}>
    {student ? <WorkspaceDetail title={student.name} description={`${student.className} · ${student.admissionNumber}`}>
      <button type="button" className={workspaceControlClass} onClick={() => { setStudent(undefined); setSearch(""); }}>Change</button>
    </WorkspaceDetail> : <>
      <label className="grid gap-1 text-sm font-semibold">Find student
        <input type="search" className={workspaceInputClass} placeholder="Search by name or admission number"
          maxLength={200} value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      {searching && !options?.periodsUnavailable && (results?.students.length ? <ul aria-label="Matching students" className="max-h-48 space-y-1 overflow-y-auto p-0.5">
        {results.students.map(match => <li key={match.id}>
          <button type="button" className={`${workspaceControlClass} w-full text-left`} onClick={() => setStudent(match)}>
            <span className="mr-auto">{match.name} · {match.className} · {match.admissionNumber}</span>
          </button>
        </li>)}
      </ul> : <p role="status" className="text-sm text-ui-fg-muted">
        {results ? "No students found. Try a full admission number." : "Finding students…"}
      </p>)}
    </>}
    {options?.periodsUnavailable && <p role="status" className="text-sm text-ui-fg-muted">The academic periods couldn’t be loaded.</p>}
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-1 text-sm font-semibold">Session
        <select required className={workspaceInputClass} disabled={!options?.sessions.length} value={sessionId}
          onChange={event => { setSessionId(event.target.value); setTermId(""); }}>
          <option value="">Select a session</option>
          {options?.sessions.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">Term
        <select required className={workspaceInputClass} disabled={!session?.terms.length} value={termId} onChange={event => setTermId(event.target.value)}>
          <option value="">Select a term</option>
          {session?.terms.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
        </select>
      </label>
    </div>
    <button type="submit" className={workspacePrimaryClass} disabled={!student || !term}>Continue to arrears review</button>
  </form>;
}

export function DocumentedArrearsReview({ scope, student, period }: ReviewTarget) {
  const convex = useConvex();
  const record = useMutation(arrears.confirmDocumentedArrears);
  const [draft, setDraft] = useState({ sourceReference: "", asOf: "", dueDate: "", amount: "", reason: "", bankAccountId: "" });
  const [review, setReview] = useState<{ request: Request; data: FunctionReturnType<typeof arrears.previewDocumentedArrears>; key: string }>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState<string>();
  if (recorded) return <p role="status">Outstanding fees recorded as {recorded}. No payment was recorded.</p>;
  const bank = review?.data.bankTransferAccount;

  return <div className="space-y-4">
    <WorkspaceDetail title={student} rows={[["Record under", period]]} />
    {!review ? <form className="space-y-3" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setError("");
      const [whole, fraction = ""] = draft.amount.trim().split(".");
      const amountMinor = Number(`${whole}${fraction.padEnd(2, "0")}`);
      const asOf = parseWallClockInTimezone(`${draft.asOf}T00:00`);
      const dueDate = parseWallClockInTimezone(`${draft.dueDate}T23:59`);
      if (!asOf || !dueDate || !/^\d+(?:\.\d{1,2})?$/.test(draft.amount.trim()) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        setError("Enter valid dates and an amount above zero, with no more than two decimal places.");
        return;
      }
      setBusy(true);
      try {
        const request: Request = { ...scope, asOf, dueDate, amountMinor, sourceReference: draft.sourceReference, reason: draft.reason,
          ...(draft.bankAccountId ? { bankAccountId: draft.bankAccountId as NonNullable<Request["bankAccountId"]> } : {}) };
        const data = await convex.query(arrears.previewDocumentedArrears, request);
        setReview({ request, data, key: crypto.randomUUID() });
      } catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t review these outstanding fees.")); }
      finally { setBusy(false); }
    }}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        {([ ["sourceReference", "School record reference", "text"], ["asOf", "Balance as of", "date"],
          ["dueDate", "Due date", "date"], ["amount", "Amount (NGN)", "text"], ["reason", "Reason for recording", "text"] ] as const).map(([field, label, type]) =>
          <label key={field} className="space-y-1 text-sm font-semibold">{label}
            <input required className={workspaceInputClass} type={type} inputMode={field === "amount" ? "decimal" : undefined}
              maxLength={field === "amount" ? 18 : 200} value={draft[field]}
              onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
          </label>)}
        <BankAccountSelection schoolId={scope.schoolId} currency="NGN" label="Bank transfer account (optional)"
          value={draft.bankAccountId} onChange={bankAccountId => setDraft({ ...draft, bankAccountId })} />
      </fieldset>
      <button type="submit" className={workspacePrimaryClass} disabled={busy}>Review before recording</button>
    </form> : <>
      <WorkspaceDetail title="Review the school record" rows={[["School record reference", review.data.sourceReference],
        ["Melo record reference", "Assigned after recording"], ["Balance as of", billingDate(review.request.asOf, true)],
        ["Due date", billingDate(review.request.dueDate, true)], ["Amount", formatBillingMinor(review.request.amountMinor, "NGN")],
        ["Reason", review.data.reason],
        ["Bank transfer details", bank ? `${bank.label || bank.bankName} · ${bank.maskedAccountNumber}${bank.isDefault ? " (school default)" : ""}`
          : "None. No default NGN bank account is set."]]} />
      <WorkspaceDetail title="Compare with existing bills" description="If the fees may already be on a bill, stop and check the school record first.">
        {review.data.existingBills.length ? <ul className="divide-y divide-ui-border text-sm">
          {review.data.existingBills.map(bill => <li key={bill.invoiceId} className="py-2">{bill.invoiceNumber} · {bill.name} · {formatMoney(bill.balanceDue, bill.currency)} due</li>)}
        </ul> : <p className="text-sm">No existing bills to compare.</p>}
      </WorkspaceDetail>
      <p className="text-sm">Recording creates an unpaid fee. It does not record a payment or issue a receipt.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)} />I checked that these fees aren’t already billed.</label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setConfirmed(false); setError(""); }}>Back</button>
        <button type="button" className={workspacePrimaryClass} disabled={!confirmed || busy} onClick={async () => {
          setBusy(true);
          setError("");
          try { setRecorded((await record({ ...review.request, reviewedVersion: review.data.reviewedVersion, confirmedNotAlreadyBilled: true, idempotencyKey: review.key })).invoiceNumber); }
          catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t confirm the record. Check this review again.")); }
          finally { setBusy(false); }
        }}>Record outstanding fees</button>
      </div>
    </>}
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
