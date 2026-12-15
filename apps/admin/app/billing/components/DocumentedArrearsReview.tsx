"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { parseWallClockInTimezone } from "@/commsSchedule";
import { formatBillingMinor, formatMoney } from "../utils";
import { billingDate } from "./BillingRecordDetails";

const arrears = api.functions.billingClassBills;
type Request = FunctionArgs<typeof arrears.previewDocumentedArrears>;
type ReviewTarget = { scope: Pick<Request, "schoolId" | "studentId" | "sessionId" | "termId">; student: string; period: string };

export function SelectDocumentedArrears({ schoolId }: { schoolId: Request["schoolId"] }) {
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [termId, setTermId] = useState("");
  const [target, setTarget] = useState<ReviewTarget>();
  const number = admissionNumber.trim();
  const options = useQuery(arrears.getDocumentedArrearsOptions, target ? "skip" : { schoolId, admissionNumber: number || undefined });
  const session = options?.sessions.find(row => row.id === sessionId);
  const term = session?.terms.find(row => row.id === termId);
  const student = options?.student?.admissionNumber === number ? options.student : null;

  if (target) return <DocumentedArrearsReview {...target} />;
  return <form className="space-y-3" onSubmit={event => {
    event.preventDefault();
    if (!student || !session || !term) return;
    setTarget({ scope: { schoolId, studentId: student.id, sessionId: session.id, termId: term.id },
      student: student.name, period: `${term.name} · ${session.name}` });
  }}>
    <label className="grid gap-1 text-sm font-semibold">Student admission number
      <input required className={workspaceInputClass} maxLength={200} value={admissionNumber} onChange={event => setAdmissionNumber(event.target.value)} />
    </label>
    {number && <p role="status" className="text-sm text-ui-fg-muted">{student ? [student.name, student.className].filter(Boolean).join(" · ")
      : options?.periodsUnavailable ? "The academic periods couldn’t be loaded." : options ? "No matching student in this school." : "Finding the student…"}</p>}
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
  const [draft, setDraft] = useState({ sourceReference: "", asOf: "", dueDate: "", amount: "", reason: "" });
  const [review, setReview] = useState<{ request: Request; data: FunctionReturnType<typeof arrears.previewDocumentedArrears>; key: string }>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState<string>();
  if (recorded) return <p role="status">Outstanding fees recorded as {recorded}. No payment was recorded.</p>;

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
        const request = { ...scope, asOf, dueDate, amountMinor, sourceReference: draft.sourceReference, reason: draft.reason };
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
      </fieldset>
      <button type="submit" className={workspacePrimaryClass} disabled={busy}>Review before recording</button>
    </form> : <>
      <WorkspaceDetail title="Review the school record" rows={[["School record reference", review.data.sourceReference],
        ["Melo record reference", "Assigned after recording"], ["Balance as of", billingDate(review.request.asOf, true)],
        ["Due date", billingDate(review.request.dueDate, true)], ["Amount", formatBillingMinor(review.request.amountMinor, "NGN")],
        ["Reason", review.data.reason]]} />
      <WorkspaceDetail title="Compare with existing bills" description="If the fees may already be on a bill, stop and check the school record first.">
        {review.data.existingBills.length ? <ul className="divide-y divide-ui-border text-sm">
          {review.data.existingBills.map(bill => <li key={bill.invoiceId} className="py-2">{bill.invoiceNumber} · {bill.name} · {formatMoney(bill.balanceDue, bill.currency)} due</li>)}
        </ul> : <p className="text-sm">No existing bills to compare.</p>}
      </WorkspaceDetail>
      <p className="text-sm">Recording creates an unpaid fee. It does not record a payment or issue a receipt.</p>
      {review.data.canRecord && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)} />I checked that these fees aren’t already billed.</label>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setConfirmed(false); setError(""); }}>Back</button>
        {review.data.canRecord ? <button type="button" className={workspacePrimaryClass} disabled={!confirmed || busy} onClick={async () => {
          setBusy(true);
          setError("");
          try { setRecorded((await record({ ...review.request, reviewedVersion: review.data.reviewedVersion, confirmedNotAlreadyBilled: true, idempotencyKey: review.key })).invoiceNumber); }
          catch (cause) { setError(getUserFacingErrorMessage(cause, "Couldn’t confirm the record. Check this review again.")); }
          finally { setBusy(false); }
        }}>Record outstanding fees</button> : <p className="self-center text-sm text-ui-fg-muted">Recording outstanding fees is not available yet.</p>}
      </div>
    </>}
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
