"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import { WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { OneOffBillDraft } from "./OneOffBillDraft";
import { BillReviewDetails, BillRunDetails } from "./OneOffBillRunDetails";
import {
  billingRuns, blockedReason, matchesReview, type Bill, type BillClass, type BillDraft, type BillPeriod,
  type BillPreview, type BillRun, type SaveReview, type Selection,
} from "./one-off-bill";

type Source = { period: BillPeriod; lockedClass?: BillClass; initialRun?: never; savedPeriod?: never } | {
  initialRun: BillRun; savedPeriod?: BillPeriod; period?: never; lockedClass?: never;
};
type Uncertain = { kind: "save"; request: SaveReview } | { kind: "check"; staleReview?: boolean };

function reviewChanged(error: unknown) {
  return error instanceof ConvexError && typeof error.data === "object" && error.data !== null &&
    "code" in error.data && error.data.code === "REVIEW_CHANGED";
}

export function OneOffBillDialog({ period, lockedClass, initialRun, savedPeriod, schoolId, onClose, connected }: Source & {
  schoolId: BillPeriod["schoolId"];
  connected: boolean;
  onClose: () => void;
}) {
  const client = useConvex();
  const save = useMutation(billingRuns.saveBillingRunReview);
  const confirm = useMutation(billingRuns.confirmBillingRun);
  const advance = useMutation(billingRuns.advanceBillingRun);
  const [selection, setSelection] = useState<Selection>(new Map());
  const [run, setRun] = useState(initialRun);
  const [review, setReview] = useState<{ bill: Bill; preview: BillPreview }>();
  const [conflicts, setConflicts] = useState<BillPreview>();
  const [uncertain, setUncertain] = useState<Uncertain>();
  const [stale, setStale] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState<"checking" | "issuing">();
  const [error, setError] = useState("");
  const windowOpen = useRef(false);
  const connection = useRef(connected);
  const interrupted = useRef(false);
  const working = useRef(false);
  const heading = useRef<HTMLDivElement>(null);

  // Cleanup happens on scope/actor changes as well as a normal close. An already sent step can still commit.
  useLayoutEffect(() => {
    windowOpen.current = true;
    return () => { windowOpen.current = false; };
  }, []);
  useLayoutEffect(() => {
    connection.current = connected;
    if (!connected && working.current) interrupted.current = true;
  }, [connected]);

  const shownPeriod = period ?? savedPeriod;
  const scopeVerified = shownPeriod?.schoolId === schoolId && (!run ||
    (shownPeriod.sessionId === run.sessionId && shownPeriod.termId === run.termId));
  const draft = period && !review && !run && !uncertain && !conflicts && !stale;
  const listedClasses = useQuery(api.functions.academic.academicSetup.listClasses,
    draft && !lockedClass ? { schoolId, sessionId: period.sessionId } : "skip");
  const classes = lockedClass ? [lockedClass] : listedClasses?.map(item => ({ classId: item._id, name: item.name }));
  const accounts = useQuery(api.functions.academic.bankAccounts.listBankAccounts, draft ? { schoolId } : "skip")
    ?.filter(account => account.status === "active" && account.currency === "NGN");

  function close() {
    windowOpen.current = false;
    onClose();
  }
  function canSend() {
    return windowOpen.current && connection.current && !interrupted.current;
  }
  async function act(work: () => Promise<unknown>) {
    if (!windowOpen.current || !connection.current || working.current) return;
    working.current = true;
    interrupted.current = false;
    setBusy("checking");
    setError("");
    try {
      await work();
    } finally {
      working.current = false;
      if (windowOpen.current) setBusy(undefined);
    }
  }
  async function saveReview(request: SaveReview) {
    if (!canSend()) return;
    try {
      const saved = await save(request);
      if (!windowOpen.current) return;
      setRun(saved);
      setReview(undefined);
      setAccepted(false);
      setUncertain(undefined);
      return saved;
    } catch (failure) {
      if (!windowOpen.current) return;
      // A stale result on the first attempt means no review was saved. After an uncertain attempt,
      // keep the original request: the error does not establish whether an earlier reply was lost.
      if (reviewChanged(failure) && !uncertain) setStale(true);
      else setUncertain({ kind: "save", request });
    }
  }
  async function preview(draftValues: BillDraft) {
    if (!period) return;
    await act(async () => {
      const bill = { schoolId, sessionId: period.sessionId, termId: period.termId, ...draftValues };
      try {
        const checked = await client.query(billingRuns.previewBillingRun, bill);
        if (!canSend()) return;
        if (!matchesReview(bill, checked)) {
          setConflicts(checked);
          return;
        }
        setReview({ bill, preview: checked });
      } catch {
        if (windowOpen.current) setError("We couldn’t review this bill. Check your connection and the selected term, account and students, then try again.");
      }
    });
  }
  async function issueSteps(start: BillRun) {
    if (!canSend() || start.state !== "ready") return;
    setBusy("issuing");
    let current = start;
    while (canSend() && current.state === "ready") {
      const result = await advance({ schoolId, runId: current.runId, expectedStep: current.nextStep });
      if (!windowOpen.current) return;
      setRun(result);
      // Let staff see new blockers before choosing whether to continue the remaining recipients.
      if (result.blocked > current.blocked || result.nextStep <= current.nextStep) return;
      current = result;
    }
  }
  async function confirmReview() {
    if (!scopeVerified || !accepted) return;
    await act(async () => {
      const current = run ?? (review && await saveReview({ ...review.bill, reviewedVersion: review.preview.reviewedVersion,
        idempotencyKey: crypto.randomUUID() }));
      if (!current || !canSend()) return;
      let confirming = true;
      try {
        const confirmed = await confirm({ schoolId, runId: current.runId, reviewedVersion: current.reviewedVersion });
        if (!windowOpen.current) return;
        setRun(confirmed);
        setAccepted(false);
        confirming = false;
        await issueSteps(confirmed);
      } catch (failure) {
        if (windowOpen.current) setUncertain({ kind: "check", staleReview: confirming && reviewChanged(failure) });
      }
    });
  }
  async function readRun(current: BillRun, resume: boolean) {
    await act(async () => {
      try {
        const checked = await client.query(billingRuns.getBillingRun, { schoolId, runId: current.runId });
        if (!windowOpen.current) return;
        setRun(checked);
        setStale(checked.state === "review" && uncertain?.kind === "check" && uncertain.staleReview === true);
        setAccepted(false);
        setUncertain(undefined);
        if (resume && scopeVerified && checked.sessionId === shownPeriod?.sessionId && checked.termId === shownPeriod.termId) await issueSteps(checked);
      } catch {
        if (windowOpen.current) setUncertain({ kind: "check", staleReview: uncertain?.kind === "check" && uncertain.staleReview });
      }
    });
  }
  const title = uncertain?.kind === "save" ? "Review not confirmed" : uncertain ? "Issuance not confirmed" :
    conflicts || stale ? "Review the selected students" : review || run?.state === "review" ? "Review one-off bill" : !run ? "Create one-off bill" :
    run.state === "stopped" ? "Issuance stopped" : run.state === "finished" ? (run.blocked ? "Issuance finished with blocked bills" : "One-off bills issued") :
    busy === "issuing" ? "Issuing one-off bills" : run.blocked ? "Issuance needs attention" : "Issuance paused";
  useEffect(() => { heading.current?.focus(); }, [title]);
  const reviewCount = review?.preview.count ?? run?.count;

  return <WorkspaceDialog title={title} description={shownPeriod ? [lockedClass?.name, shownPeriod.termName, shownPeriod.sessionName, "NGN"].filter(Boolean).join(" · ") : "NGN"}
    onClose={close} placement="right" wide scrollBody>
    <div ref={heading} tabIndex={-1} aria-label={title} className="space-y-3">
      {!connected && <p role="status" className="text-sm text-ui-fg-muted">Not connected. Reconnect to continue.</p>}
      {run && !scopeVerified && (run.state === "review" || run.state === "ready") && <p role="status" className="text-sm text-ui-fg-muted">The saved session and term couldn’t be verified. You can view this request, but you can’t confirm or resume it.</p>}
      {error && <p role="alert" className="text-sm font-bold text-status-error-fg">{error}</p>}
      {period && (!run || run.state === "review") && <div hidden={!draft}>
        <OneOffBillDraft period={period} classes={classes} selection={selection} onSelection={setSelection}
          accounts={accounts} busy={Boolean(busy)} canPreview={connected} onPreview={values => void preview(values)} />
      </div>}
      {(conflicts || stale) && <>
        <p role="alert" className="text-sm font-bold text-status-error-fg">No bills were issued from this review. The students or bill details changed.{!run && " Check them before reviewing again."}</p>
        {conflicts?.classes.filter(group => group.conflictCount > 0).map(group => <section key={group.classId} className="text-sm">
          <h3 className="font-bold">{group.name}</h3>
          <ul>{group.rows.filter(row => row.conflict).map(row => <li key={row.studentId}>
            {row.name ?? selection.get(group.classId)?.find(student => student.studentId === row.studentId)?.name ?? "Student unavailable"}
            {row.conflict && ` · ${blockedReason(row.conflict)}`}
          </li>)}</ul>
        </section>)}
      </>}
      {uncertain && <p role="alert" className="rounded-lg border border-dashed border-ui-border p-3 text-sm text-status-warning-fg">
        {uncertain.kind === "save" ? "We couldn’t confirm that this review was saved. Retry saving the same review or find it under Bill issuance in All-school Billing."
          : "We couldn’t confirm what happened. Check this request under Bill issuance. Don’t create another batch."}
      </p>}
      {review && !stale && <BillReviewDetails bill={review.preview} selection={selection} />}
      {run && !conflicts && !stale && <BillRunDetails run={run} schoolId={schoolId} selection={selection} lockedClass={lockedClass} uncertain={Boolean(uncertain)} issuing={busy === "issuing"} scopeVerified={scopeVerified} onOpenInvoice={close} />}
      {scopeVerified && (review || run?.state === "review") && !uncertain && !stale && <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={accepted} disabled={Boolean(busy)} onChange={event => setAccepted(event.target.checked)} />
        I checked the students, amounts and bank transfer details. Issuing these bills won’t record a payment.
      </label>}
      {!draft && <footer className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        {period && !run && !uncertain && (conflicts || stale || review) && <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => {
          setReview(undefined);
          setConflicts(undefined);
          setStale(false);
          setAccepted(false);
        }}>Back to selection</button>}
        <button type="button" className={workspaceControlClass} onClick={close}>{run?.state === "finished" || run?.state === "stopped" ? "Back to invoices" : "Close for now"}</button>
        {uncertain?.kind === "save" && <button type="button" className={workspacePrimaryClass} disabled={!connected || Boolean(busy)}
          onClick={() => void act(() => saveReview(uncertain.request))}>{busy ? "Saving…" : "Retry saving this review"}</button>}
        {uncertain?.kind === "check" && run && <button type="button" className={workspacePrimaryClass} disabled={!connected || Boolean(busy)}
          onClick={() => void readRun(run, false)}>{busy ? "Checking…" : "Check issuance status"}</button>}
        {!uncertain && !stale && (review || run?.state === "review") && <button type="button" className={workspacePrimaryClass} disabled={!scopeVerified || !connected || Boolean(busy) || !accepted}
          onClick={() => void confirmReview()}>{busy ? "Checking…" : `Confirm and issue ${reviewCount} ${reviewCount === 1 ? "bill" : "bills"}`}</button>}
        {!uncertain && run?.state === "ready" && busy !== "issuing" && <button type="button" className={workspacePrimaryClass}
          disabled={!scopeVerified || !connected || Boolean(busy)} onClick={() => void readRun(run, true)}>
          {busy ? "Checking…" : run.blocked ? `Resume ${run.pending} pending ${run.pending === 1 ? "bill" : "bills"}` : "Resume issuance"}
        </button>}
      </footer>}
    </div>
  </WorkspaceDialog>;
}
