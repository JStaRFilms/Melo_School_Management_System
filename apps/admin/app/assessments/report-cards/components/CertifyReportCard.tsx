"use client";
import { reportCardReviewKey } from "@school/shared/exam-recording";
import Link from "next/link";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
} from "lucide-react";
import { api } from "../../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../../packages/convex/_generated/dataModel";
import type { ReportCardCertificationState } from "../../../../../../packages/convex/functions/academic/reportCardCertificationState";
import { evaluateReportCardReadiness, hasEffectiveCapability, type ReportCardSheetData } from "@school/shared";
import { useAuth } from "@/AuthProvider";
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
  branchName,
  onNextStudent,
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
  branchName?: string;
  onNextStudent?: () => void;
}) {
  const { workspaceAccess } = useAuth();
  const allowed =
    workspaceAccess?.state === "ready" &&
    workspaceAccess.branch.schoolId === schoolId &&
    hasEffectiveCapability(workspaceAccess, "academic.report_cards.publish_final");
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
  const [reviewedKey, setReviewedKey] = useState<string | null>(null);
  const certifiedHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (certifiedAtLocal !== null) certifiedHeading.current?.focus();
  }, [certifiedAtLocal]);

  function closeCertification() {
    setReviewedKey(null);
    setConfirmation("");
    setError("");
  }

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

  function closeRecertification() {
    setRecertOpen(false);
    setOpenedRecertSnapshot(null);
    setRecertReason("");
    setRecertConfirmation("");
    setAckFamily(false);
    setNotifyParents(false);
    setRecertError("");
  }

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

  if (reportCard.certifiedAt || certifiedAtLocal !== null || certificationState?.issued) {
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
    const canOpenRecertification = Boolean(certificationState?.canRecertify && certificationState.liveReviewedKey &&
      (previewMode === "live" || !onPreviewModeChange));
    const canSubmitRecert =
      Boolean(allowed) &&
      canOpenRecertification &&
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
              ? "border-dashed border-status-warning-border bg-status-warning-bg"
              : "border-ui-border bg-ui-surface"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {drift === "outdated" ? (
                <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-status-warning-fg" />
              ) : (
                <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-status-success-fg" />
              )}
              <h2 ref={certifiedHeading} tabIndex={-1} className="font-bold text-ui-fg">
                {drift === "outdated" ? "Certified copy outdated" : "Certified copy saved"}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge label={`Rev. ${currentRevision}`} tone="neutral" />
              {publication?.isIncluded && <StatusBadge label="Released to families" tone="success" />}
            </div>
          </div>

          <p className="text-xs leading-relaxed text-ui-fg-muted">
            The fixed copy is available for staff review and printing. Certification does not release it to families.
          </p>

          {issued && (
            <p className="text-[11px] font-medium text-ui-fg-muted">
              Issued {new Date(issued.issuedAt).toLocaleString()} by {issued.issuedByName}.
            </p>
          )}

          {certifiedAtLocal !== null && onNextStudent && (
            <button type="button" className={workspacePrimaryClass} onClick={onNextStudent}>Review next student</button>
          )}
          {drift !== "outdated" && !publication?.isIncluded && <p className="text-xs text-ui-fg-muted">
            Next step:{" "}
            <Link
              href={releaseHref}
              className="inline-flex items-center gap-1 font-semibold text-ui-fg underline underline-offset-2"
            >
              <span>Open Class result release</span>
              <ExternalLink className="h-3 w-3" />
            </Link>{" "}
            to review release for this class and term.
          </p>}
        </div>

        {/* Success feedback */}
        {recertSuccess && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-status-success-border bg-status-success-bg p-3 text-xs font-semibold text-status-success-fg"
          >
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{recertSuccess}</span>
          </div>
        )}

        {/* Drift / Re-certification panel */}
        {drift === "outdated" && issued && (
          <section aria-label="Re-certification" className="space-y-3 rounded-[14px] border border-ui-border bg-ui-surface p-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <RefreshCw aria-hidden="true" className="h-4 w-4 shrink-0 text-status-warning-fg" />
                <h2 className="text-sm font-extrabold">Changes since Rev. {currentRevision}</h2>
              </div>
              <p className="text-xs leading-relaxed text-ui-fg-muted">
                The certified copy hasn’t changed. Review the updated report before saving a new revision.
              </p>
              {changedAreas.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {changedAreas.map((area) => (
                    <span
                      key={area}
                      className="rounded-md border border-status-warning-border bg-status-warning-bg px-2 py-0.5 text-[11px] font-semibold text-status-warning-fg"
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
                className={`${workspaceControlClass} w-full`}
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
                className="space-y-1.5 rounded-xl border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg"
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

            {(recertOpen || (allowed && canOpenRecertification)) && (
              <div>
                  {!recertOpen && <button
                    type="button"
                    onClick={() => {
                      if (!allowed || !canOpenRecertification || !certificationState?.liveReviewedKey) return;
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
                    }}
                    className={`${workspacePrimaryClass} w-full`}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>
                      {requiresFamilyAck
                        ? `Review & publish Rev. ${nextRevision}`
                        : `Re-certify as Rev. ${nextRevision}`}
                    </span>
                  </button>}
                {recertOpen && (
                  <WorkspaceDialog title={requiresFamilyAck ? "Publish updated report" : "Re-certify report card"}
                    description={[branchName || reportCard.schoolName, reportCard.className, reportCard.termName, reportCard.sessionName].filter(Boolean).join(" · ")}
                    placement="right" wide closeDisabled={recertPending} onClose={closeRecertification}>
                    <fieldset disabled={recertPending} className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase text-ui-fg-muted">Confirm student</p>
                        <p className="break-words text-xl font-extrabold tracking-tight">{certificationState?.livePreview?.student.displayName || reportCard.student.displayName || reportCard.student.name}</p>
                        <p className="text-xs text-ui-fg-muted">{expectedAdmissionNumber} · {reportCard.className}</p>
                      </div>
                      <StatusBadge label={`Rev. ${currentRevision} → ${nextRevision}`} tone="neutral" />
                    </div>
                    {isRecertSnapshotStale && (
                      <div
                        role="alert"
                        className="space-y-2 rounded-xl border border-dotted border-status-error-border bg-status-error-bg p-3 text-xs leading-relaxed text-status-error-fg"
                      >
                        <p className="font-bold">
                          Report or release state changed since you opened this form
                        </p>
                        <p>
                          Review the latest live preview and re-confirm before re-certifying.
                        </p>
                        <button type="button" onClick={closeRecertification} className={workspaceControlClass}>Back to updated report</button>
                      </div>
                    )}
                    {!canOpenRecertification && !isRecertSnapshotStale && <p role="status" className="text-xs text-status-warning-fg">This report can’t be re-certified right now. Go back to the report to check what changed.</p>}
                    {requiresFamilyAck ? (
                      <div className="rounded-xl border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-xs leading-relaxed text-status-warning-fg">
                        <p className="font-bold">Already released to families</p>
                        <p className="mt-0.5">
                          Re-certifying creates Rev. {nextRevision} and immediately replaces
                          the report parents see in the portal. Rev. {currentRevision} stays
                          preserved in audit history.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs leading-relaxed text-ui-fg-muted">
                        Creates Rev. {nextRevision} and keeps Rev. {currentRevision} in audit history.{" "}
                        {publication
                          ? "This report stays private until you release it to this student."
                          : "This report stays private until the class results are released."}
                      </p>
                    )}

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <label
                          htmlFor="recertify-reason-input"
                          className="text-xs font-semibold"
                        >
                          Reason for re-certification
                        </label>
                        <span id="recertify-reason-count" className="text-xs text-ui-fg-muted">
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
                        placeholder="Example: Corrected a Mathematics exam score"
                        className={`${workspaceInputClass} block w-full py-2`}
                      />
                    </div>

                    <label
                      htmlFor="recertify-admission-number"
                      className="block space-y-1 text-xs font-semibold"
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
                        autoComplete="off" spellCheck={false} className={`${workspaceInputClass} block w-full`}
                      />
                    </label>

                    {requiresFamilyAck && (
                      <>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm">
                          <input
                            type="checkbox"
                            checked={ackFamily}
                            onChange={(e) => setAckFamily(e.target.checked)}
                            className="mt-0.5 size-4 shrink-0 accent-ui-accent"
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
                              notifyParents ? "bg-ui-accent" : "border border-ui-border bg-ui-surface-subtle"
                            }`}
                          >
                            <span
                              className={`inline-block size-4 rounded-full shadow-xs transition ${notifyParents ? "translate-x-4 bg-ui-accent-contrast" : "translate-x-0.5 bg-ui-fg"}`}
                            />
                          </button>
                        </div>}
                      </>
                    )}

                    {recertError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-xs font-medium text-status-error-fg"
                      >
                        {recertError}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={recertPending}
                        onClick={closeRecertification}
                        className={workspaceControlClass}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!canSubmitRecert}
                        onClick={async () => {
                          if (!canSubmitRecert || !openedRecertSnapshot) return;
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
                            closeRecertification();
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
                        className={workspacePrimaryClass}
                      >
                        {recertPending
                          ? "Updating…"
                          : requiresFamilyAck
                            ? `Confirm & publish Rev. ${nextRevision}`
                            : `Confirm Rev. ${nextRevision}`}
                      </button>
                    </div>
                    </fieldset>
                  </WorkspaceDialog>
                )}
              </div>
            )}
          </section>
        )}

        {/* Unavailable drift reason */}
        {drift === "unavailable" && certificationState?.driftUnavailableReason && (
          <div
            role="status"
            className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-xs text-ui-fg-muted"
          >
            <span className="font-semibold text-ui-fg">Re-certification unavailable: </span>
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

  const { student } = reportCard;
  const admissionMatches = confirmation === student.admissionNumber;
  const hasBlockers = hasUnversionedPolicy || hasPendingScores || hasCumulativeBlocker;
  const reportChanged = reviewedKey !== null && reviewedKey !== reportCardReviewKey(reportCard);
  const isDisabled = pending || hasBlockers || !admissionMatches || reportChanged;
  const context = [branchName || reportCard.schoolName, reportCard.className, reportCard.termName, reportCard.sessionName]
    .filter(Boolean).join(" · ");

  async function confirmCertification() {
    if (isDisabled || !canUseGradingPolicy || reviewedKey === null) return;
    setPending(true);
    setError("");
    try {
      const issuedAt = await certify({
        schoolId,
        releaseKind,
        studentId: student._id as Id<"students">,
        classId: reportCard.classId as Id<"classes">,
        sessionId: sessionId as Id<"academicSessions">,
        termId: termId as Id<"academicTerms">,
        confirmation,
        reviewedKey,
      });
      closeCertification();
      setCertifiedAtLocal(issuedAt);
    } catch {
      setError("Couldn’t confirm certification. Check the latest report before trying again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="Certification" className="space-y-2 rounded-[14px] border border-ui-border bg-ui-surface p-3.5 text-sm">
      <h2 className="text-base font-extrabold">Certification</h2>
      <p className="text-xs leading-relaxed text-ui-fg-muted">Review the scores, comments and report details before certifying. Certification saves a fixed copy; it does not release the report to families.</p>
      <button type="button" className={workspacePrimaryClass} onClick={() => setReviewedKey(reportCardReviewKey(reportCard))}>
        Certify this report card
      </button>
      {reviewedKey !== null && <WorkspaceDialog title="Certify report card" description={context} placement="right" wide closeDisabled={pending} onClose={closeCertification}>
      <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase text-ui-fg-muted">Confirm student</p>
          <p className="break-words text-xl font-extrabold leading-tight tracking-tight">{student.displayName || student.name}</p>
          <p className="text-xs text-ui-fg-muted">{student.admissionNumber} · {reportCard.className}</p>
        </div>
        <StatusBadge label="Not certified" tone="neutral" />
      </div>
      <div className="flex items-start gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3">
        <FileText aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-ui-accent-fg" />
        <div>
          <p className="font-bold">Save a fixed report card</p>
          <p className="mt-1 text-xs leading-relaxed">Certification saves a fixed copy for staff review and printing. It does not release the report to families.</p>
        </div>
      </div>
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
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); void confirmCertification(); }}>
          <div>
            <label htmlFor="certify-admission-number" className="block text-sm font-semibold">Admission number</label>
            <input id="certify-admission-number" value={confirmation} disabled={pending} autoComplete="off" spellCheck={false}
              placeholder={`Enter ${student.admissionNumber}`} onChange={event => setConfirmation(event.target.value)}
              aria-describedby="certify-admission-hint" className={`${workspaceInputClass} mt-1 block w-full`} />
            <p id="certify-admission-hint" className="mt-1 text-xs text-ui-fg-muted">
              {confirmation && !admissionMatches
                ? `Admission number does not match ${student.admissionNumber} exactly.`
                : `Enter ${student.admissionNumber} exactly to confirm this student.`}
            </p>
          </div>
          {reportChanged && <p role="status" className="text-status-warning-fg">This report changed. Close this panel and review the latest report before certifying.</p>}
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={isDisabled} className={`${workspacePrimaryClass} disabled:border disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted disabled:opacity-100`}>
              {pending ? "Certifying…" : "Confirm certification"}
            </button>
            <button type="button" disabled={pending} className={workspaceControlClass} onClick={closeCertification}>Cancel</button>
          </div>
          {pending ? <p role="status" className="text-ui-fg-muted">Saving certified report card…</p> : hasBlockers ? (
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
              </ul>
            </div>
          ) : null}
          {error && <p role="alert" className="text-status-error-fg">{error}</p>}
        </form>
      )}
      </div>
      </WorkspaceDialog>}
    </section>
  );
}
