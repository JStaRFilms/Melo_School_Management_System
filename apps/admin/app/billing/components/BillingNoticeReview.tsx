import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const notices = api.functions.billingNotices;
type PreviewArgs = FunctionArgs<typeof notices.previewBillingNotice>;
export type BillingNoticeScope = Extract<PreviewArgs["scope"], { kind: "invoice" | "batch" }>;
const label = "grid gap-1 text-xs font-extrabold";
const eligibility = { eligible: "Eligible", cleared: "Balance cleared", cancelled: "Cancelled", draft: "Draft" };

export function BillingNoticeReview({ schoolId, branchName, source, onClose, canConfigure, onOpenSettings }: {
  schoolId: Id<"schools">; branchName: string; source?: BillingNoticeScope; onClose: () => void;
  canConfigure?: boolean; onOpenSettings?: () => void;
}) {
  const client = useConvex();
  const queue = useMutation(notices.queueBillingNotice);
  const terms = useQuery(api.functions.billingCollections.listCollectionTerms, source ? "skip" : { schoolId });
  const classes = useQuery(notices.listBillingNoticeClasses, source ? "skip" : { schoolId });
  const [classId, setClassId] = useState("");
  const [termId, setTermId] = useState("");
  const [review, setReview] = useState<{ args: Omit<PreviewArgs, "utcDate">; quote: FunctionReturnType<typeof notices.previewBillingNotice>; key: string }>();
  const [queued, setQueued] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const reviewKeys = useRef(new Map<string, string>());
  const selectedClass = classes?.find(row => row.id === classId);
  const selectedTerm = terms?.terms.find(row => row.termId === termId);
  const scope = source ?? (selectedClass && selectedTerm ? { kind: "class" as const, classId: selectedClass.id, termId: selectedTerm.termId } : null);
  const title = source?.kind === "batch" ? "Review new-bill email"
    : source?.kind === "invoice" ? "Review payment reminder" : "Review outstanding-fee reminder";

  const preview = useCallback(async (scope: PreviewArgs["scope"]) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const args: Omit<PreviewArgs, "utcDate"> = { schoolId, kind: scope.kind === "batch" ? "new_bill" : "fee_reminder", scope };
      const quote = await client.query(notices.previewBillingNotice, { ...args, utcDate: new Date().toISOString().slice(0, 10) });
      const key = reviewKeys.current.get(quote.reviewedVersion) ?? crypto.randomUUID();
      reviewKeys.current.set(quote.reviewedVersion, key);
      setReview({ args, quote, key });
    } catch (cause) {
      setReview(undefined);
      setError(getUserFacingErrorMessage(cause, "The invoices and recipients couldn’t be reviewed."));
    } finally { running.current = false; setBusy(false); }
  }, [client, schoolId]);

  useEffect(() => {
    if (source) void preview(source);
  }, [preview, source]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope || running.current) return;
    if (!review) {
      if (!source) await preview(scope);
      return;
    }
    if (!review.quote.deliveryEnabled || !review.quote.emailConfigured || !review.quote.recipientCount) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await queue({ ...review.args, reviewedVersion: review.quote.reviewedVersion, idempotencyKey: review.key });
      setQueued(result.recipientCount);
      appToast.success("Guardian emails queued");
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "Queueing wasn’t confirmed. Check the outbox or retry this review."));
    } finally { running.current = false; setBusy(false); }
  }

  return <WorkspaceDialog title={title} description={branchName} placement="right" wide onClose={onClose} closeDisabled={busy}>
    {queued !== undefined ? <WorkspaceDetail title={`${queued} ${queued === 1 ? "email" : "emails"} queued`} description="Queueing does not confirm delivery to an inbox.">
      <Link href="/admin/communications" className={workspaceControlClass}>Open outbox</Link>
    </WorkspaceDetail> : <form className="grid gap-3" onSubmit={submit}>
      {source?.kind === "batch" && <p className="text-sm text-ui-fg-muted">The bills were issued. Only invoices created in this batch are included, and email does not change them.</p>}
      {!review && !source && <fieldset disabled={busy} className="grid gap-3">
        <label className={label}>Term<select className={workspaceInputClass} required value={termId} onChange={event => setTermId(event.target.value)}>
          <option value="">{terms ? "Select a term" : "Loading terms…"}</option>
          {terms?.terms.map(term => <option key={term.termId} value={term.termId}>{term.termName} · {term.sessionName}</option>)}
        </select></label>
        <label className={label}>Class<select className={workspaceInputClass} required value={classId} onChange={event => setClassId(event.target.value)}>
          <option value="">{classes ? "Select a class" : "Loading classes…"}</option>
          {classes?.map(klass => <option key={klass.id} value={klass.id}>{klass.name}</option>)}
        </select></label>
      </fieldset>}
      {review && <>
        <WorkspaceDetail title="Invoices in this review" description={[review.quote.schoolName, review.quote.termName, selectedClass?.name].filter(Boolean).join(" · ")} rows={[
          ["Invoices checked", review.quote.invoices.length], ["Eligible issued invoices", review.quote.eligibleCount],
          ...(review.quote.skippedAtIssue === null ? [] : [["Invoices that already existed", review.quote.skippedAtIssue] as [string, number]]),
        ]}>
          <details className="text-sm"><summary>View invoices and exclusions</summary><ul className="divide-y divide-ui-border">
            {review.quote.invoices.map(row => <li key={row.invoiceId} className="flex justify-between gap-2 py-2"><span>{row.number}</span><span>{eligibility[row.state]}</span></li>)}
          </ul></details>
        </WorkspaceDetail>
        <WorkspaceDetail title="Who can receive this email" rows={[
          ["Eligible guardians", review.quote.guardianCount], ["Unique email addresses", review.quote.recipientCount],
          ...(review.quote.optedOutGuardianCount > 0 ? [["Guardians who turned off these emails", review.quote.optedOutGuardianCount] as [string, number]] : []),
          ["Students without an eligible email address", review.quote.skippedStudentCount],
          ["Shared sending limit left today (UTC)", review.quote.remainingDailyQuota],
        ]} />
        <WorkspaceDetail title="Email preview" rows={[["From", review.quote.senderName], ["Subject", review.quote.subject]]}>
          <p className="text-sm">{review.quote.body}</p><p className="text-xs text-ui-fg-muted">View Billing opens Family Portal after sign-in. The email contains no student names, invoice numbers, amounts or bank details.</p>
        </WorkspaceDetail>
        {!review.quote.deliveryEnabled ? <p role="status" className="text-sm">{review.quote.paused
          ? "Sending billing emails is paused. Try again later."
          : <>Billing emails are turned off for this school. {canConfigure
            ? <>Enable them in <Link href="/billing#settings" onClick={onOpenSettings} className="font-semibold text-ui-accent-fg underline">Billing Settings</Link> to send notices.</>
            : "Ask someone who manages Billing Settings to turn them on."}</>}</p>
          : !review.quote.emailConfigured ? <p role="status" className="text-sm">The school’s email sender is unavailable.</p>
          : !review.quote.recipientCount ? <p role="status" className="text-sm">No eligible email addresses in this review.</p>
          : <p className="text-xs text-ui-fg-muted">Invoices and guardian links are checked again before sending. Other emails may use the remaining quota first.</p>}
      </>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {source && !review && !error && <p role="status" className="text-sm text-ui-fg-muted">Reviewing invoices and recipients…</p>}
        {(!source || review) && <button type="submit" className={workspacePrimaryClass} disabled={busy || !scope || Boolean(review && (!review.quote.deliveryEnabled || !review.quote.emailConfigured || !review.quote.recipientCount))}>
          {busy ? "Please wait…" : review ? `Queue ${review.quote.recipientCount} ${review.quote.recipientCount === 1 ? "email" : "emails"}` : "Preview invoices and recipients"}</button>}
        {(review || (source && error)) && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => {
          if (source) void preview(source);
          else { setReview(undefined); setError(""); }
        }}>Review again</button>}
      </div>
    </form>}
  </WorkspaceDialog>;
}
