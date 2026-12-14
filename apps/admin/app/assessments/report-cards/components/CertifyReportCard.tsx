"use client";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import Link from "next/link";
import { workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { evaluateReportCardReadiness, type ReportCardSheetData } from "@school/shared";
import { formatChangedArea } from "./certificationLabels";

type ResultRow = ReportCardSheetData["results"][number];

const PRIOR_TERM_LABELS: Record<"first" | "second", string> = {
  first: "First Term",
  second: "Second Term",
};

const RECERTIFY_BLOCKER_COPY: Record<
  ReportCardCertificationState["liveReadinessBlockers"][number],
  string
> = {
  pending_scores: "Some subject scores are still incomplete.",
  cumulative_incomplete: "Cumulative annual scores are missing required prior-term totals.",
  grading_policy_unversioned: "No active versioned grading policy is saved for this school.",
  historical_period: "This class, session, or term is outside the active correction window.",
  regrade_locked: "A session scoring regrade is currently pending or in progress.",
  releases_paused: "Class result releases are paused for this school.",
  already_current: "The certified report already matches the latest saved records.",
  revision_limit_reached: "This report has reached the maximum number of revisions for this term.",
  post_release_admin_required:
    "Only a school administrator can publish a replacement after class release.",
  not_included_in_release:
    "This student was not included in the released class roster and cannot be amended here.",
  narrative_mode: "This class uses narrative progress reports for this session.",
  report_conflict: "Conflicting report or release records require review before re-certifying.",
};

function missingScoreComponents(
  result: ResultRow,
  config?: ReportCardSheetData["assessmentConfig"],
): string[] {
  const enabled: Array<{ label: string; value: number | null }> = [];
  if (!config || config.ca1Max > 0) enabled.push({ label: "CA1", value: result.ca1 });
  if (!config || config.ca2Max > 0) enabled.push({ label: "CA2", value: result.ca2 });
  if (!config || config.ca3Max > 0) enabled.push({ label: "CA3", value: result.ca3 });
  if (!config || config.examMax > 0) enabled.push({ label: "Exam", value: result.examScore });

  const nullFields = enabled
    .filter((entry) => entry.value === null)
    .map((entry) => entry.label);
  if (nullFields.length > 0) return nullFields;
  // Unsaved standalone rows carry zero placeholders until the score sheet is saved.
  return enabled.map((entry) => entry.label);
}

export function CertifyReportCard({
  reportCard,
  sessionId,
  termId,
  schoolId,
  canEnterScores = true,
  canManageGrading = true,
  canAdjustScores = true,
  certificationState,
  previewMode = "issued",
  onPreviewModeChange,
}: {
  reportCard: ReportCardSheetData;
  sessionId: string;
  termId: string;
  schoolId: Id<"schools">;
  canEnterScores?: boolean;
  canManageGrading?: boolean;
  canAdjustScores?: boolean;
  certificationState?: ReportCardCertificationState | null;
  previewMode?: "issued" | "live";
  onPreviewModeChange?: (mode: "issued" | "live") => void;
}) {
  const allowed = useQuery(
    api.functions.academic.rbac.hasViewerCapability,
    { schoolId, capability: "academic.report_cards.publish_final" },
  );
  const certify = useMutation(
    api.functions.academic.reportCards.certifyStudentReportCard,
  );
  const recertify = useMutation(
    api.functions.academic.reportCards.recertifyStudentReportCard,
  );

  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [certifiedAtLocal, setCertifiedAtLocal] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Re-certification form state
  const [recertOpen, setRecertOpen] = useState(false);
  const [openedRecertSnapshot, setOpenedRecertSnapshot] = useState<{
    issuedId: Id<"issuedReportCards">;
    publicationId: Id<"classResultPublications"> | null;
    liveReviewedKey: string;
    admissionNumber: string;
  } | null>(null);
  const [recertReason, setRecertReason] = useState("");
  const [recertConfirmation, setRecertConfirmation] = useState("");
  const [ackFamily, setAckFamily] = useState(false);
  const [notifyParents, setNotifyParents] = useState(false);
  const [recertPending, setRecertPending] = useState(false);
  const [recertError, setRecertError] = useState("");
  const [recertSuccess, setRecertSuccess] = useState<string | null>(null);
  const recertInputRef = useRef<HTMLInputElement>(null);

  const releaseKind = reportCard.releaseKind ?? "full_term";
  const releaseHref = `/assessments/report-cards/release?${new URLSearchParams({
    sessionId,
    termId,
    classId: reportCard.classId,
    schoolId,
    releaseKind,
  })}`;
  const scoreEntryHref = (subjectId?: string) => {
    const params = new URLSearchParams({
      sessionId,
      termId,
      classId: reportCard.classId,
      studentId: reportCard.student._id,
    });
    if (subjectId) params.set("subjectId", subjectId);
    return `/assessments/results/entry?${params}`;
  };
  const backfillHref = `/assessments/report-cards/backfill?${new URLSearchParams({
    sessionId,
    classId: reportCard.classId,
  })}`;
  const manualAdjustmentsHref = `/assessments/report-cards/manual-adjustments?${new URLSearchParams({
    sessionId,
    termId,
    classId: reportCard.classId,
    studentId: reportCard.student._id,
  })}`;

  if (reportCard.certifiedAt || certifiedAtLocal) {
    const issued = certificationState?.issued ?? null;
    const publication = certificationState?.publication ?? null;
    const drift = certificationState?.drift ?? "current";
    const changedAreas = certificationState?.changedAreas ?? [];
    const blockers = (certificationState?.liveReadinessBlockers ?? []).filter(
      (b) => b !== "already_current",
    );
    const currentRevision = issued?.revision ?? reportCard.revision ?? 1;
    const nextRevision = currentRevision + 1;
    const requiresFamilyAck = Boolean(certificationState?.requiresFamilyVisibilityAck);
    const trimmedReason = recertReason.trim();
    const currentAdmissionNumber =
      certificationState?.livePreview?.student.admissionNumber ??
      reportCard.student.admissionNumber;
    const expectedAdmissionNumber =
      openedRecertSnapshot?.admissionNumber ?? currentAdmissionNumber;
    const currentPublicationId = publication?.publicationId ?? null;
    const isRecertSnapshotStale =
      recertOpen &&
      openedRecertSnapshot !== null &&
      (openedRecertSnapshot.issuedId !== issued?.id ||
        openedRecertSnapshot.publicationId !== currentPublicationId ||
        openedRecertSnapshot.liveReviewedKey !== certificationState?.liveReviewedKey);
    const recertAdmissionMatches = recertConfirmation === expectedAdmissionNumber;
    const canSubmitRecert =
      Boolean(allowed) &&
      Boolean(certificationState?.canRecertify) &&
      Boolean(issued) &&
      Boolean(openedRecertSnapshot) &&
      !isRecertSnapshotStale &&
      !recertPending &&
      trimmedReason.length >= 10 &&
      trimmedReason.length <= 500 &&
      recertAdmissionMatches &&
      (!requiresFamilyAck || ackFamily);

    return (
      <div className="space-y-3">
        {/* Certified summary card */}
        <div
          className={`rounded-2xl border p-4 text-sm space-y-3 ${
            drift === "outdated"
              ? "border-amber-200 bg-amber-50/60"
              : "border-emerald-200/80 bg-emerald-50/40"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {drift === "outdated" ? (
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
              )}
              <span className="font-bold text-slate-950">
                {drift === "outdated" ? "Certified copy outdated" : "Certified copy saved"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                Rev. {currentRevision}
              </span>
              {publication?.isIncluded && (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  Released to families
                </span>
              )}
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-700">
            Certified copy saved. Certification locks this student&apos;s report for staff
            review and printing, but does not publish it to parents. Printing and downloads
            preserve the issued scores, comments and grading policy.
          </p>

          {issued && (
            <p className="text-[11px] font-medium text-slate-500">
              Issued {new Date(issued.issuedAt).toLocaleString()} by {issued.issuedByName}.
            </p>
          )}

          <p className="text-xs text-slate-700">
            Next step:{" "}
            <Link
              href={releaseHref}
              className="inline-flex items-center gap-1 font-semibold text-slate-950 underline underline-offset-2 hover:text-slate-700"
            >
              <span>Open Class result release</span>
              <ExternalLink className="h-3 w-3" />
            </Link>{" "}
            to publish reviewed reports for this class and term.
          </p>
        </div>

        {/* Success feedback */}
        {recertSuccess && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{recertSuccess}</span>
          </div>
        )}

        {/* Drift / Re-certification panel */}
        {drift === "outdated" && issued && (
          <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-xs space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 text-amber-600 shrink-0" />
                <h4 className="text-sm font-bold text-slate-950">
                  Live records changed after Rev. {currentRevision}
                </h4>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                Changes do not update a certified copy automatically. Review the updated preview
                and re-certify so the latest changes carry down.
              </p>
              {changedAreas.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {changedAreas.map((area) => (
                    <span
                      key={area}
                      className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-950"
                    >
                      {formatChangedArea(area)}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {onPreviewModeChange && certificationState?.livePreview && (
              <button
                type="button"
                onClick={() =>
                  onPreviewModeChange(previewMode === "live" ? "issued" : "live")
                }
                className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 transition hover:bg-amber-100"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>
                  {previewMode === "live"
                    ? `Switch back to Certified copy (Rev. ${currentRevision})`
                    : "Preview updated live report"}
                </span>
              </button>
            )}

            {blockers.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950 space-y-1.5"
              >
                <p className="font-bold">Re-certification currently blocked</p>
                <ul className="list-disc pl-4 space-y-1">
                  {blockers.map((code) => (
                    <li key={code}>
                      <span>{RECERTIFY_BLOCKER_COPY[code] ?? code}</span>
                      {code === "pending_scores" && (
                        <>
                          {" "}
                          <Link
                            href={scoreEntryHref()}
                            className="font-semibold underline"
                          >
                            Open score entry
                          </Link>
                        </>
                      )}
                      {code === "cumulative_incomplete" && (
                        <>
                          {" "}
                          <Link
                            href={manualAdjustmentsHref}
                            className="font-semibold underline"
                          >
                            Manual adjustments
                          </Link>
                        </>
                      )}
                      {code === "grading_policy_unversioned" && (
                        <>
                          {" "}
                          <Link
                            href="/assessments/setup/grading-bands"
                            className="font-semibold underline"
                          >
                            Grading bands setup
                          </Link>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {allowed && certificationState?.canRecertify && (
              <div className="pt-1 space-y-3">
                {!recertOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (!certificationState.liveReviewedKey) return;
                      setOpenedRecertSnapshot({
                        issuedId: issued.id,
                        publicationId: currentPublicationId,
                        liveReviewedKey: certificationState.liveReviewedKey,
                        admissionNumber: currentAdmissionNumber,
                      });
                      setRecertOpen(true);
                      setRecertConfirmation("");
                      setAckFamily(false);
                      setNotifyParents(false);
                      setRecertError("");
                      setRecertSuccess(null);
                      onPreviewModeChange?.("live");
                    }}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>
                      {requiresFamilyAck
                        ? `Review & publish Rev. ${nextRevision}`
                        : `Re-certify as Rev. ${nextRevision}`}
                    </span>
                  </button>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    {isRecertSnapshotStale && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-relaxed text-rose-950 space-y-2"
                      >
                        <p className="font-bold">
                          Report or release state changed since you opened this form
                        </p>
                        <p>
                          Review the latest live preview and re-confirm before re-certifying.
                        </p>
                        {certificationState.liveReviewedKey && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!certificationState.liveReviewedKey) return;
                              setOpenedRecertSnapshot({
                                issuedId: issued.id,
                                publicationId: currentPublicationId,
                                liveReviewedKey: certificationState.liveReviewedKey,
                                admissionNumber: currentAdmissionNumber,
                              });
                              setRecertConfirmation("");
                              setAckFamily(false);
                              setRecertError("");
                              onPreviewModeChange?.("live");
                            }}
                            className="inline-flex min-h-9 items-center rounded-lg border border-rose-300 bg-white px-3 py-1 font-bold text-rose-950 hover:bg-rose-100"
                          >
                            Load latest preview &amp; re-confirm
                          </button>
                        )}
                      </div>
                    )}
                    {requiresFamilyAck ? (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-relaxed text-rose-950">
                        <p className="font-bold">Already released to families</p>
                        <p className="mt-0.5">
                          Re-certifying creates Rev. {nextRevision} and immediately replaces
                          the report parents see in the portal. Rev. {currentRevision} stays
                          preserved in audit history.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-600">
                        Creates Rev. {nextRevision} and keeps Rev. {currentRevision} in audit history.{" "}
                        {publication
                          ? "This report stays private until you release it to this student."
                          : "This report stays private until the class results are released."}
                      </p>
                    )}

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="recertify-reason-input"
                          className="text-xs font-semibold text-slate-800"
                        >
                          Reason for re-certification
                        </label>
                        <span id="recertify-reason-count" className="text-xs text-slate-500">
                          {trimmedReason.length}/500 (min 10)
                        </span>
                      </div>
                      <textarea
                        id="recertify-reason-input"
                        rows={3}
                        maxLength={500}
                        value={recertReason}
                        onChange={(e) => {
                          setRecertReason(e.target.value);
                          setRecertError("");
                        }}
                        aria-describedby="recertify-reason-count"
                        placeholder="e.g. Corrected Mathematics exam score after remarking..."
                        className="block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal text-slate-900 outline-none focus:border-slate-400"
                      />
                    </div>

                    <label
                      htmlFor="recertify-admission-number"
                      className="block space-y-1 text-xs font-semibold text-slate-800"
                    >
                      <span>
                        Confirm admission number: {expectedAdmissionNumber}
                      </span>
                      <input
                        id="recertify-admission-number"
                        ref={recertInputRef}
                        value={recertConfirmation}
                        onChange={(e) => {
                          setRecertConfirmation(e.target.value);
                          setRecertError("");
                        }}
                        className="block min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-slate-400"
                      />
                    </label>

                    {requiresFamilyAck && (
                      <>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-800">
                          <input
                            type="checkbox"
                            checked={ackFamily}
                            onChange={(e) => setAckFamily(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                          />
                          <span>
                            I confirm this updated report (Rev. {nextRevision}) should replace
                            what families see in the portal.
                          </span>
                        </label>
                        {releaseKind === "full_term" && <div className="flex items-start justify-between gap-3 rounded-xl border border-ui-border bg-ui-surface p-2.5 text-xs text-ui-fg">
                          <div className="space-y-0.5">
                            <p className="font-semibold">
                              Notify this student&apos;s parents of the updated report
                            </p>
                            <p className="text-[11px] text-ui-fg-muted">
                              Sends a portal link email only to this student&apos;s active linked
                              guardians (no scores or grades in the email).
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={notifyParents}
                            aria-label="Notify this student's parents of the updated report"
                            onClick={() => setNotifyParents((prev) => !prev)}
                            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                              notifyParents ? "bg-slate-900" : "bg-slate-200"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition ${
                                notifyParents ? "translate-x-4" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>}
                      </>
                    )}

                    {recertError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                      >
                        {recertError}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={recertPending}
                        onClick={() => {
                          setRecertOpen(false);
                          setOpenedRecertSnapshot(null);
                          setRecertReason("");
                          setRecertConfirmation("");
                          setAckFamily(false);
                          setNotifyParents(false);
                          setRecertError("");
                        }}
                        className="flex-1 min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!canSubmitRecert}
                        onClick={async () => {
                          if (!openedRecertSnapshot || isRecertSnapshotStale) return;
                          setRecertPending(true);
                          setRecertError("");
                          try {
                            const result = await recertify({
                              schoolId,
                              releaseKind,
                              studentId: reportCard.student._id as Id<"students">,
                              classId: reportCard.classId as Id<"classes">,
                              sessionId: sessionId as Id<"academicSessions">,
                              termId: termId as Id<"academicTerms">,
                              expectedIssuedReportCardId: openedRecertSnapshot.issuedId,
                              expectedPublicationId: openedRecertSnapshot.publicationId,
                              liveReviewedKey: openedRecertSnapshot.liveReviewedKey,
                              confirmation: recertConfirmation,
                              reason: trimmedReason,
                              ...(requiresFamilyAck
                                ? {
                                    acknowledgeFamilyVisibility: true,
                                    ...(releaseKind === "full_term" && notifyParents ? { notifyParents: true } : {}),
                                  }
                                : {}),
                            });
                            setRecertOpen(false);
                            setOpenedRecertSnapshot(null);
                            setRecertReason("");
                            setRecertConfirmation("");
                            setAckFamily(false);
                            setNotifyParents(false);
                            onPreviewModeChange?.("issued");
                            setRecertSuccess(
                              result.updatedPublishedRelease
                                ? result.emailCampaignId
                                  ? `Published Rev. ${result.revision}. Families now see the updated certified copy and parent email notifications have been queued.`
                                  : `Published Rev. ${result.revision}. Families now see the updated certified copy.`
                                : `Re-certified as Rev. ${result.revision}. Previous revision preserved in audit history.`,
                            );
                          } catch (e) {
                            setRecertError(
                              e instanceof Error ? e.message : "Re-certification failed.",
                            );
                          } finally {
                            setRecertPending(false);
                          }
                        }}
                        className="flex-1 min-h-10 rounded-xl bg-slate-950 px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-40"
                      >
                        {recertPending
                          ? "Updating…"
                          : requiresFamilyAck
                            ? `Confirm & publish Rev. ${nextRevision}`
                            : `Confirm Rev. ${nextRevision}`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Unavailable drift reason */}
        {drift === "unavailable" && certificationState?.driftUnavailableReason && (
          <div
            role="status"
            className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600"
          >
            <span className="font-semibold text-slate-800">Re-certification unavailable: </span>
            {certificationState.driftUnavailableReason}
          </div>
        )}
      </div>
    );
  }

  if (!allowed) return null;

  const needsGradingPolicy = releaseKind !== "midterm_ca" || reportCard.midtermGradingMode !== "raw_ca_only";
  const canUseGradingPolicy = !needsGradingPolicy || reportCard.gradingPolicy?.source === "current";
  const {
    isCumulativeBlocked: hasCumulativeBlocker,
    hasPendingScores,
    hasScoringPolicyWarning: hasUnversionedPolicy,
  } = evaluateReportCardReadiness(reportCard);
  const incompleteScoreSubjects = reportCard.results.filter(
    (result) => !result.isRecorded,
  );

  const incompleteCumulativeSubjects = reportCard.results.filter(
    (result) =>
      result.calculationMode === "cumulative_annual" &&
      result.isCumulativeComplete === false,
  );
  const missingPriorTermSubjects = incompleteCumulativeSubjects.filter(
    (result) =>
      (result.missingHistoricalTerms ?? []).some(
        (term) => term === "first" || term === "second",
      ),
  );
  const otherIncompleteCumulativeSubjects = incompleteCumulativeSubjects.filter(
    (result) =>
      result.isRecorded &&
      !(result.missingHistoricalTerms ?? []).some(
        (term) => term === "first" || term === "second",
      ),
  );

  const admissionMatches = confirmation === reportCard.student.admissionNumber;
  const isDisabled =
    pending ||
    hasUnversionedPolicy ||
    hasPendingScores ||
    hasCumulativeBlocker ||
    !admissionMatches;

  return (
    <section aria-label="Certification" className="space-y-2 rounded-[14px] border border-ui-border bg-ui-surface p-3.5 text-sm">
      <h2 className="text-base font-extrabold">Certification</h2>
      <p className="text-xs leading-relaxed text-ui-fg-muted">Review the scores, comments and report details before certifying. Certification saves a fixed copy; it does not release the report to families.</p>
      <details className="space-y-3">
      <summary className={`${workspacePrimaryClass} w-fit cursor-pointer`}>
        Certify this report card
      </summary>
      {!canUseGradingPolicy ? (
        <div role="status" className="space-y-1 rounded border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">
          <p className="font-semibold">
            Certification blocked: historical grading policy unavailable
          </p>
          {/* Historical grading recovery workflow is tracked in #142. */}
          <p>
            Historical records without an issued grading policy cannot be certified using
            today&apos;s policy. Complete historical grading recovery before certifying this
            report.
          </p>
        </div>
      ) : (
        <>
          <label
            htmlFor="certify-admission-number"
            className="block text-xs font-semibold text-slate-800"
          >
            Confirm admission number: {reportCard.student.admissionNumber}
            <input
              id="certify-admission-number"
              ref={inputRef}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              aria-describedby={
                isDisabled && !pending ? "certify-blockers" : undefined
              }
              className={`${workspaceInputClass} mt-1 block`}
            />
          </label>
          <button
            type="button"
            disabled={isDisabled}
            aria-describedby={
              isDisabled && !pending ? "certify-blockers" : undefined
            }
            className={workspacePrimaryClass}
            onClick={async () => {
              setPending(true);
              setError("");
              try {
                const issuedAt = await certify({
                  schoolId,
                  releaseKind,
                  studentId: reportCard.student._id as Id<"students">,
                  classId: reportCard.classId as Id<"classes">,
                  sessionId: sessionId as Id<"academicSessions">,
                  termId: termId as Id<"academicTerms">,
                  confirmation,
                  reviewedKey: reportCardReviewKey(reportCard),
                });
                setConfirmation("");
                setCertifiedAtLocal(
                  typeof issuedAt === "number" ? issuedAt : Date.now(),
                );
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "Certification failed",
                );
              } finally {
                setPending(false);
              }
            }}
          >
            {pending ? "Certifying…" : "Confirm certification"}
          </button>
          {pending ? (
            <p role="status" className="text-ui-fg-muted">
              Saving certified report card...
            </p>
          ) : isDisabled ? (
            <div
              id="certify-blockers"
              role="status"
              className="space-y-2 rounded border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg"
            >
              <p className="font-semibold">Why certification is currently disabled</p>
              <ul className="list-disc pl-5 space-y-1.5">
                {hasUnversionedPolicy && (
                  <li>
                    No saved grading policy version is active for this school.{" "}
                    {canManageGrading && <Link
                      href="/assessments/setup/grading-bands"
                      className="font-semibold underline"
                    >
                      Open grading bands setup
                    </Link>}
                  </li>
                )}
                {incompleteScoreSubjects.length > 0 ? (
                  <li>
                    Incomplete current-term scores ({incompleteScoreSubjects.length} subject
                    {incompleteScoreSubjects.length === 1 ? "" : "s"}):
                    <ul className="mt-1 list-disc pl-5 space-y-1">
                      {incompleteScoreSubjects.map((result) => {
                        const pendingComponents =
                          result.pendingComponentSubjects ?? [];
                        if (pendingComponents.length > 0) {
                          return (
                            <li key={result.subjectId}>
                              <span className="font-medium">{result.subjectName}</span>{" "}
                              (calculated subject; complete component scores:{" "}
                              {pendingComponents.map((component, index) => (
                                <span key={component.subjectId}>
                                  {index > 0 ? ", " : ""}
                                  {canEnterScores ? <Link
                                    href={scoreEntryHref(component.subjectId)}
                                    className="font-semibold underline"
                                  >
                                    {component.subjectName}
                                  </Link> : component.subjectName}
                                </span>
                              ))}
                              )
                            </li>
                          );
                        }
                        const missing = missingScoreComponents(
                          result,
                          reportCard.assessmentConfig,
                        );
                        return (
                          <li key={result.subjectId}>
                            <span className="font-medium">{result.subjectName}</span>
                            {missing.length > 0
                              ? ` (missing ${missing.join(", ")})`
                              : " (scores not saved)"}{" "}
                            {canEnterScores && <Link
                              href={scoreEntryHref(result.subjectId)}
                              className="font-semibold underline"
                            >
                              Complete scores
                            </Link>}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ) : hasPendingScores ? (
                  <li>
                    {reportCard.summary.pendingSubjects} subject
                    {reportCard.summary.pendingSubjects === 1 ? "" : "s"} still
                    need scores saved.{" "}
                    {canEnterScores && <Link
                      href={scoreEntryHref()}
                      className="font-semibold underline"
                    >
                      Open score entry
                    </Link>}
                  </li>
                ) : null}
                {missingPriorTermSubjects.length > 0 && (
                  <li>
                    Missing prior-term totals for cumulative annual calculation (
                    {missingPriorTermSubjects.length} subject
                    {missingPriorTermSubjects.length === 1 ? "" : "s"}):
                    <ul className="mt-1 list-disc pl-5 space-y-1">
                      {missingPriorTermSubjects.map((result) => {
                        const missingTerms = (result.missingHistoricalTerms ?? [])
                          .filter(
                            (term): term is "first" | "second" =>
                              term === "first" || term === "second",
                          )
                          .map((term) => PRIOR_TERM_LABELS[term]);
                        return (
                          <li key={result.subjectId}>
                            <span className="font-medium">{result.subjectName}</span>
                            {missingTerms.length > 0
                              ? ` (missing ${missingTerms.join(", ")})`
                              : ""}
                          </li>
                        );
                      })}
                    </ul>
                    {canAdjustScores && <span className="mt-1 flex flex-wrap gap-3">
                      <Link
                        href={backfillHref}
                        className="font-semibold underline"
                      >
                        Historical backfill
                      </Link>
                      <Link href={manualAdjustmentsHref} className="font-semibold underline">
                        Manual adjustments
                      </Link>
                    </span>}
                  </li>
                )}
                {otherIncompleteCumulativeSubjects.length > 0 && (
                  <li>
                    Cumulative annual results are still incomplete for{" "}
                    {otherIncompleteCumulativeSubjects
                      .map((result) => result.subjectName)
                      .join(", ")}
                    .{" "}
                    {canAdjustScores && <Link
                      href={manualAdjustmentsHref}
                      className="font-semibold underline"
                    >
                      Manual adjustments
                    </Link>}
                  </li>
                )}
                {!admissionMatches && (
                  <li>
                    {confirmation.length === 0
                      ? `Enter ${reportCard.student.admissionNumber} to confirm this student.`
                      : `Admission number does not match ${reportCard.student.admissionNumber} exactly.`}{" "}
                    <button
                      type="button"
                      onClick={() => inputRef.current?.focus()}
                      className="font-semibold underline"
                    >
                      Focus admission number
                    </button>
                  </li>
                )}
              </ul>
            </div>
          ) : null}
        </>
      )}
      {error && (
        <p role="alert" className="text-status-error-fg">
          {error}
        </p>
      )}
      </details>
    </section>
  );
}
