"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { formatMoneyMajor } from "@school/shared/format";
import { WorkspaceDialog } from "@school/ui";
import { formatDateTimeInTimezone, parseWallClockInTimezone } from "@/commsSchedule";

const contributions = api.functions.eventContributions;
type Selection = FunctionArgs<typeof contributions.previewEventContribution>["selection"];
type Review = FunctionReturnType<typeof contributions.previewEventContribution>;
type Kind = Selection["kind"];
const button = "min-h-11 rounded-lg border border-ui-border px-3 text-sm font-semibold text-ui-accent-fg hover:bg-ui-surface-subtle disabled:opacity-50";
const field = "min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm text-ui-fg";

export function EventContributionReview({ schoolId, event, timezone, onClose }: {
  schoolId: Id<"schools">; event: { _id: Id<"schoolEvents">; title: string }; timezone: string; onClose: () => void;
}) {
  const convex = useConvex();
  const write = useMutation(contributions.saveEventContribution);
  const [kind, setKind] = useState<Kind>("required_contribution");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [admissionNumber, setAdmissionNumber] = useState("");
  const [students, setStudents] = useState<{ id: Id<"students">; name: string; admissionNumber: string }[]>([]);
  const [bankAccountId, setBankAccountId] = useState<Id<"schoolBankAccounts">>();
  const [closes, setCloses] = useState("");
  const [review, setReview] = useState<{ data: Review; key: string; timezone: string }>();
  const [saved, setSaved] = useState(false);
  const [emailPreview, setEmailPreview] = useState<FunctionReturnType<typeof api.functions.billingNotices.previewBillingNotice>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const scope = { schoolId, eventId: event._id };
  const options = useQuery(contributions.getContributionOptions, review || saved ? "skip" : { ...scope, invoiceNumber, admissionNumber });

  async function preview(revoke = false) {
    const expiresAt = closes ? parseWallClockInTimezone(closes, timezone) : null;
    const selection: Selection | null = revoke ? { kind, revoke: true } : kind === "required_contribution"
      ? options?.invoice ? { kind, invoiceId: options.invoice.id } : null
      : bankAccountId && expiresAt && students.length ? { kind, studentIds: students.map(student => student.id), bankAccountId, expiresAt } : null;
    if (!selection || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const data = await convex.query(contributions.previewEventContribution, { ...scope, selection, asOf: Date.now() });
      setReview({ data, key: crypto.randomUUID(), timezone });
    } catch (error) { setMessage(getUserFacingErrorMessage(error, "Couldn’t review the contribution.")); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!review || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const id = await write({ ...scope, selection: review.data.selection, reviewedVersion: review.data.reviewedVersion, idempotencyKey: review.key });
      setReview(undefined);
      if ("revoke" in review.data.selection) setMessage("Contribution removed. No bill or payment was changed.");
      else {
        setSaved(true);
        const asOf = Date.now();
        try {
          setEmailPreview(await convex.query(api.functions.billingNotices.previewBillingNotice, { schoolId, kind: review.data.selection.kind,
            scope: { kind: "contribution", contributionId: id }, asOf, utcDate: new Date(asOf).toISOString().slice(0, 10) }));
        } catch { setMessage("The email review is unavailable. No email was sent."); }
      }
    } catch (error) { setMessage(getUserFacingErrorMessage(error, "Couldn’t confirm the save. Try the same review again.")); }
    finally { setBusy(false); }
  }

  const foundStudent = options?.student;
  if (options === null && !review && !saved) return <WorkspaceDialog title="School contribution" onClose={onClose}>
    <p className="text-sm text-ui-fg-muted">Contribution review is unavailable for this event.</p>
  </WorkspaceDialog>;
  return <WorkspaceDialog title="School contribution" description={review?.data.eventTitle ?? event.title} closeDisabled={busy} onClose={onClose} wide>
    <div className="space-y-4">
      {saved ? <>
        <p role="status" className="text-sm font-semibold">Contribution saved. No email was sent.</p>
        {emailPreview ? <div className="space-y-2 border-t border-ui-border pt-3 text-sm">
          <p>{emailPreview.eligibleCount} {emailPreview.eligibleCount === 1 ? "student" : "students"} in this review. {emailPreview.recipientCount} eligible email addresses.</p>
          <p>{emailPreview.skippedStudentCount} without an eligible guardian email. {emailPreview.remainingDailyQuota} emails left today (UTC).</p>
          <p className="font-semibold">{emailPreview.subject}</p><p>{emailPreview.body}</p>
          <p className="text-ui-fg-muted">The link opens Billing after sign-in. Billing emails are not available to send yet.</p>
        </div> : busy ? <p role="status" className="text-sm text-ui-fg-muted">Loading the email review…</p> : null}
      </> : review ? <>
        <h3 className="font-semibold">{"revoke" in review.data.selection ? "Remove contribution?" : "Review before saving"}</h3>
        {review.data.invoice && <div className="text-sm">
          <p>Bill {review.data.invoice.invoiceNumber}{review.data.invoice.studentName ? ` · ${review.data.invoice.studentName}` : ""}</p>
          <p>Balance {formatMoneyMajor(review.data.invoice.balanceDue, review.data.invoice.currency)}.</p>
        </div>}
        {"studentIds" in review.data.selection && review.data.destination && <>
          <p className="text-sm">{review.data.learners.length} {review.data.learners.length === 1 ? "student" : "students"}</p>
          <ul className="space-y-1 text-sm">
            {review.data.learners.map(learner => <li key={learner.id}>{learner.name ? `${learner.name} · ` : ""}{learner.admissionNumber}</li>)}
          </ul>
          <p className="text-sm">{review.data.destination.accountName} · {review.data.destination.bankName} · •••• {review.data.destination.lastFour}</p>
          <p className="text-sm">Closes {formatDateTimeInTimezone(review.data.selection.expiresAt, review.timezone)}. Giving is optional.</p>
        </>}
        <p className="text-sm text-ui-fg-muted">This does not create, change or cancel a bill. No email is sent when you save.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy} onClick={() => setReview(undefined)}>Back</button>
          <button type="button" className={button} disabled={busy} onClick={() => void confirm()}>{busy ? "Saving…" : "Confirm"}</button>
        </div>
      </> : <fieldset disabled={busy} className="min-w-0 space-y-4">
        <label className="block space-y-1 text-sm font-semibold">Contribution type
          <select className={field} value={kind} onChange={event => setKind(event.target.value === "optional_contribution" ? "optional_contribution" : "required_contribution")}>
            <option value="required_contribution">Required, existing bill</option>
            <option value="optional_contribution">Optional, school transfer</option>
          </select>
        </label>
        {kind === "required_contribution" ? <>
          <label className="block space-y-1 text-sm font-semibold">Issued bill number
            <input className={field} value={invoiceNumber} maxLength={200} onChange={event => setInvoiceNumber(event.target.value)} />
          </label>
          {invoiceNumber && options && !options.invoice && <p className="text-sm text-ui-fg-muted">No payable bill with that number in this school.</p>}
        </> : <>
          <p className="text-sm text-ui-fg-muted">Invite up to 25 students’ linked families. Giving does not affect fees owed, clearance or attendance.</p>
          <label className="block space-y-1 text-sm font-semibold">Student admission number
            <input className={field} value={admissionNumber} maxLength={200} onChange={event => setAdmissionNumber(event.target.value)} />
          </label>
          {foundStudent && <button type="button" className={button} disabled={students.length >= 25 || students.some(student => student.id === foundStudent.id)}
            onClick={() => { setStudents([...students, foundStudent]); setAdmissionNumber(""); }}>Add {foundStudent.name}</button>}
          {students.length > 0 && <ul className="space-y-1 text-sm">{students.map(student => <li key={student.id} className="flex items-center justify-between gap-2">
            {student.name} · {student.admissionNumber}
            <button type="button" className={button} aria-label={`Remove ${student.name}`} onClick={() => setStudents(students.filter(row => row.id !== student.id))}>Remove</button>
          </li>)}</ul>}
          <label className="block space-y-1 text-sm font-semibold">Verified school account
            <select className={field} value={bankAccountId ?? ""} onChange={event => setBankAccountId(options?.accounts.find(row => row.id === event.target.value)?.id)}>
              <option value="">Choose an account</option>
              {options?.accounts.map(row => <option key={row.id} value={row.id}>{row.bankName} · •••• {row.lastFour}</option>)}
            </select>
          </label>
          <label className="block space-y-1 text-sm font-semibold">Closes ({timezone})
            <input className={field} type="datetime-local" value={closes} onChange={event => setCloses(event.target.value)} />
          </label>
        </>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy || (kind === "required_contribution" ? !options?.invoice : !bankAccountId || !closes || !students.length)}
            onClick={() => void preview()}>{busy ? "Reviewing…" : "Review contribution"}</button>
          {(kind === "required_contribution" ? options?.hasRequiredLink : options?.hasOptionalInvite) &&
            <button type="button" className={button} disabled={busy} onClick={() => void preview(true)}>Remove existing contribution</button>}
        </div>
      </fieldset>}
      {message && <p role="status" className="text-sm text-ui-fg-muted">{message}</p>}
    </div>
  </WorkspaceDialog>;
}
