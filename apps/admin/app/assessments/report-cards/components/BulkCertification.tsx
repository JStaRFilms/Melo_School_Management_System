"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";

const { previewClassCertification, certifyClassReports } = api.functions.academic.bulkReportCertification;
type Preview = FunctionReturnType<typeof previewClassCertification>;
type PreviewRow = Preview["rows"][number];
type ReadyRow = Extract<PreviewRow, { status: "ready" }>;
type Scope = Omit<FunctionArgs<typeof previewClassCertification>, "page" | "pageSize">;
type Outcome = FunctionReturnType<typeof certifyClassReports>["outcomes"][number];
type Review = { idempotencyKey: string; selected: ReadyRow[] };
export const certificationDisclosure = "Certifying saves fixed copies and does not publish reports to parents.";
const issueDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });
const blockerLabels = {
  not_enrolled: "No longer enrolled in this class", narrative_report: "Narrative report. Review it individually.",
  report_conflict: "Conflicting reports on file", grading_policy: "Check the grading policy", missing_scores: "Missing scores",
  missing_prior_scores: "Missing earlier term scores", cumulative_incomplete: "Incomplete annual totals", report_unavailable: "Report unavailable",
} satisfies Record<Extract<Outcome, { status: "blocked" }>["blockers"][number], string>;

export function BulkCertification({ scope, context }: { scope: Scope; context: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={`${workspaceControlClass} justify-self-start`} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>Review bulk certification</button>
    {open && <CertificationDialog key={`${scope.schoolId}:${scope.sessionId}:${scope.termId}:${scope.classId}:${scope.releaseKind}`} scope={scope} context={context} onClose={() => setOpen(false)} />}
  </>;
}

function CertificationDialog({ scope, context, onClose }: { scope: Scope; context: string; onClose: () => void }) {
  const { schoolId, classId, sessionId, termId, releaseKind } = scope;
  const [pages, setPages] = useState<NonNullable<Preview["nextPage"]>[]>([]);
  const page = pages.at(-1);
  const [pageSize, setPageSize] = useState(8);
  const [retry, setRetry] = useState(0);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Review>();
  const [outcomes, setOutcomes] = useState<Outcome[]>();
  const [pending, setPending] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const inFlight = useRef(false);
  const commit = useMutation(certifyClassReports);
  const previewKey = retry % 2 === 0 ? "preview" : "retry";
  const queries = useMemo((): RequestForQueries => ({ [previewKey]: { query: previewClassCertification,
    args: { schoolId, classId, sessionId, termId, ...(releaseKind ? { releaseKind } : {}), pageSize, ...(page ? { page } : {}) } } }),
  [schoolId, classId, sessionId, termId, releaseKind, pageSize, page, previewKey]);
  const preview = useQueries(queries)[previewKey] as Preview | Error | undefined;
  const rows = preview && !(preview instanceof Error) ? preview.rows : [];
  const ready = rows.filter(row => row.status === "ready");
  const chosenRows = ready.filter(row => chosen[row.studentId] === row.reviewedKey);
  const blocked = rows.filter(row => row.status === "blocked");
  const already = rows.filter(row => row.status === "already_certified");
  const next = preview && !(preview instanceof Error) ? preview.nextPage : null;

  function reviewSelection() {
    if (!chosenRows.length) return;
    setReview({ idempotencyKey: crypto.randomUUID(), selected: chosenRows });
  }

  async function certify() {
    if (!review || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setWriteFailed(false);
    try {
      const result = await commit({ ...scope, idempotencyKey: review.idempotencyKey,
        selected: review.selected.map(({ studentId, reviewedKey }) => ({ studentId, reviewedKey })) });
      setOutcomes(result.outcomes);
      setChosen({});
    } catch {
      setWriteFailed(true);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function backToPreview() {
    setReview(undefined);
    setOutcomes(undefined);
    setWriteFailed(false);
  }

  return <WorkspaceDialog title="Bulk report-card certification" description={context} placement="right" wide closeDisabled={pending} onClose={onClose}>
    <div className="space-y-3 text-sm">
      <p className="text-ui-fg-muted">Certification saves a final copy of each selected report. It does not release reports to families.</p>
      {review && outcomes ? <>
        <p role="status" className="font-bold">{outcomes.filter(row => row.status === "certified").length} of {review.selected.length} reports certified.</p>
        <ul className="divide-y divide-ui-border" aria-label="Certification outcomes">{review.selected.map(row => {
          const outcome = outcomes.find(item => item.studentId === row.studentId);
          const label = outcome?.status === "certified" ? "Certified" : outcome?.status === "already_certified" ? "Already certified"
            : outcome?.status === "changed" ? "Changed since review. Review again." : outcome?.status === "blocked" ? `Blocked: ${outcome.blockers.map(code => blockerLabels[code]).join("; ")}` : "Not confirmed";
          return <li key={row.studentId} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-semibold">{row.studentName}</span><span>{label}</span></li>;
        })}</ul>
        <button type="button" className={workspaceControlClass} onClick={backToPreview}>Back to preview</button>
      </> : review ? <>
        <h3 className="font-extrabold">Confirm {review.selected.length} {review.selected.length === 1 ? "report" : "reports"}</h3>
        <ul className="divide-y divide-ui-border" aria-label="Reports to certify">{review.selected.map(row =>
          <li key={row.studentId} className="flex flex-wrap justify-between gap-2 py-2"><span className="font-semibold">{row.studentName}</span><span className="text-ui-fg-muted">{row.admissionNumber}</span></li>)}</ul>
        {writeFailed && <p role="alert" className="text-status-error-fg">Couldn’t confirm the outcome. Retry this same selection to check or finish certification.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={pending} onClick={() => void certify()}>
            {pending ? "Checking certification…" : writeFailed ? "Retry confirmation" : "Confirm certification"}
          </button>
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={backToPreview}>Back to preview</button>
        </div>
      </> : preview instanceof Error ? <>
        <p role="alert">Couldn’t load the preview. Check that the class, session and term are active, then try again.</p>
        <button type="button" className={workspaceControlClass} onClick={() => { setPageSize(size => Math.max(1, Math.floor(size / 2))); setRetry(value => value + 1); }}>Retry preview</button>
      </> : !preview ? <p role="status">Checking which reports can be certified…</p> : <>
        <p role="status" className="font-semibold">This page: {ready.length} eligible · {blocked.length} ineligible · {already.length} already certified</p>
        {!rows.length && <p>No reports on this page.</p>}
        <ul className="divide-y divide-ui-border" aria-label="Report certification preview">{rows.map(row => <li key={row.studentId} className="py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {row.status === "ready" ? <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold"><input type="checkbox" checked={chosen[row.studentId] === row.reviewedKey}
              onChange={event => setChosen({ ...chosen, [row.studentId]: event.target.checked ? row.reviewedKey : "" })} />{row.studentName}</label>
              : <span className="font-semibold">{row.studentName}</span>}
            <StatusBadge label={row.status === "ready" ? "Ready to certify" : row.status === "blocked" ? "Blocked" : "Already certified"}
              tone={row.status === "ready" ? "info" : row.status === "blocked" ? "warning" : "success"}
              borderStyle={row.status === "blocked" ? "dashed" : "solid"} />
          </div>
          <p className="text-xs text-ui-fg-muted">{row.admissionNumber}</p>
          {row.status === "already_certified" && <p className="mt-1 text-xs text-ui-fg-muted">Certified {issueDate.format(row.issuedAt)}{row.issuedByName ? ` by ${row.issuedByName}` : ""}.</p>}
          {row.status === "blocked" && <>
            <ul className="mt-1 text-xs text-ui-fg-muted">{row.blockers.map(code => <li key={code}>{blockerLabels[code]}
              {code === "missing_scores" && "missingScores" in row && row.missingScores.length ? `: ${row.missingScores.map(item => item.subjectName).join(", ")}` : ""}
              {code === "missing_prior_scores" && "missingPrior" in row && row.missingPrior.length ? `: ${row.missingPrior.map(item => item.subjectName).join(", ")}` : ""}</li>)}</ul>
            <div className="flex flex-wrap gap-x-3">
              <Link href={`/assessments/report-cards?${new URLSearchParams({ schoolId, classId, sessionId, termId, studentId: row.studentId, ...(releaseKind ? { releaseKind } : {}) })}`}
                aria-label={`Open report for ${row.studentName}`} className="inline-flex min-h-11 items-center text-xs font-extrabold text-ui-accent-fg hover:underline">Open report</Link>
              {row.blockers.includes("missing_scores") && <Link
                href={`/assessments/results/entry?${new URLSearchParams({ schoolId, classId, sessionId, termId, studentId: row.studentId, ...("missingScores" in row && row.missingScores[0] ? { subjectId: row.missingScores[0].subjectId } : {}) })}`}
                className="inline-flex min-h-11 items-center text-xs font-extrabold text-ui-accent-fg hover:underline">Open score entry<span className="sr-only"> for {row.studentName}</span></Link>}
              {row.blockers.includes("missing_prior_scores") && <Link
                href={`/assessments/report-cards/backfill?${new URLSearchParams({ sessionId, classId })}`}
                className="inline-flex min-h-11 items-center text-xs font-extrabold text-ui-accent-fg hover:underline">Open historical backfill</Link>}
            </div>
          </>}
        </li>)}</ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={!chosenRows.length} onClick={reviewSelection}>Review selected ({chosenRows.length})</button>
          <div className="flex flex-wrap gap-2">
            {page && <button type="button" className={workspaceControlClass} onClick={() => { setChosen({}); setPages(pages.slice(0, -1)); }}>Previous page</button>}
            {next && <button type="button" className={workspaceControlClass} onClick={() => { setChosen({}); setPages([...pages, next]); }}>Next page</button>}
          </div>
        </div>
      </>}
    </div>
  </WorkspaceDialog>;
}
