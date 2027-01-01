"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDirtyForm } from "@school/shared/drafts";
import { useActiveBranch } from "@/useActiveBranch";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { getUserFacingErrorMessage, type ReportCardSheetData } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { appToast } from "@school/shared/toast";

type SelectorOption = { id: string; name: string };
type StudentOption = {
  studentId: string;
  studentName: string;
  admissionNumber: string;
};
type TermKey = "first" | "second" | "current";
type BaseResultRow = ReportCardSheetData["results"][number];
type ManualAdjustment = NonNullable<BaseResultRow["manualAdjustment"]> & {
  reason: string;
  createdAt: number;
  updatedAt: number;
  createdBy: string;
  updatedBy: string;
};
type ResultRow = Omit<BaseResultRow, "manualAdjustment"> & {
  manualAdjustment: ManualAdjustment | null;
};
type ManualAdjustmentRecord = Omit<ManualAdjustment, "divisor" | "computedAverage"> & {
  _id: string;
  subjectId: string;
};

type Draft = {
  enabled: boolean;
  includedTerms: TermKey[];
  finalTotalOverride: string;
};

const SAVE_TOAST_ID = "admin-manual-adjustments-save-result";
const TERM_KEYS: TermKey[] = ["first", "second", "current"];
const TERM_LABELS: Record<TermKey, string> = {
  first: "1st",
  second: "2nd",
  current: "3rd",
};

function valueForTerm(row: ResultRow, key: TermKey) {
  if (key === "first") return row.firstTermTotal ?? null;
  if (key === "second") return row.secondTermTotal ?? null;
  return row.currentTermTotal ?? null;
}

function availableTerms(row: ResultRow) {
  return TERM_KEYS.filter((key) => valueForTerm(row, key) !== null);
}

function normalizeTerms(values: TermKey[]) {
  const selected = new Set(values);
  return TERM_KEYS.filter((key) => selected.has(key));
}

function calculateDraftAverage(row: ResultRow, draft: Draft) {
  const values = draft.includedTerms.map((key) => valueForTerm(row, key));
  if (values.length === 0 || values.some((value) => value === null)) return null;
  const total = (values as number[]).reduce((sum, value) => sum + value, 0);
  return Math.round((total / values.length) * 100) / 100;
}

function formatScore(value: number | null) {
  if (value === null) return "—";
  return value.toFixed(2);
}

function seedDraft(row: ResultRow): Draft {
  const saved = row.manualAdjustment;
  return {
    enabled: Boolean(saved),
    includedTerms: saved?.includedTerms ?? availableTerms(row),
    finalTotalOverride:
      saved?.finalTotalOverride !== null && saved?.finalTotalOverride !== undefined
        ? String(saved.finalTotalOverride)
        : "",
  };
}

function sameDraftAsSaved(row: ResultRow, draft: Draft) {
  const saved = row.manualAdjustment;
  if (!saved) return !draft.enabled;
  if (!draft.enabled) return false;

  const savedTerms = normalizeTerms(saved.includedTerms);
  const draftTerms = normalizeTerms(draft.includedTerms);
  const savedFinal = saved.finalTotalOverride === null ? "" : String(saved.finalTotalOverride);
  return savedTerms.join("|") === draftTerms.join("|") && savedFinal === draft.finalTotalOverride.trim();
}

function extractPastedScores(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.split("\t")[0]?.trim() ?? "")
    .filter((value) => value.length > 0);
}

export default function ManualAdjustmentsPage() {
  const { activeBranchId: schoolId } = useActiveBranch();
  return (
    <Suspense fallback={<PageFallback />}>
      {schoolId ? <ManualAdjustmentsPageContent key={schoolId} schoolId={schoolId} /> : <PageFallback />}
    </Suspense>
  );
}

function ManualAdjustmentsPageContent({ schoolId }: { schoolId: Id<"schools"> }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selection = useMemo(
    () => ({
      sessionId: searchParams.get("sessionId"),
      termId: searchParams.get("termId"),
      classId: searchParams.get("classId"),
      studentId: searchParams.get("studentId"),
    }),
    [searchParams]
  );

  const wrongBranch = searchParams.has("schoolId") && searchParams.get("schoolId") !== schoolId;
  const sessions = useQuery(
    "functions/academic/adminSelectors:getAdminSessions" as never, { schoolId } as never
  ) as SelectorOption[] | undefined;
  const sessionIsValid = sessions?.some((option) => option.id === selection.sessionId);
  const terms = useQuery(
    "functions/academic/adminSelectors:getTermsBySession" as never,
    !wrongBranch && sessionIsValid
      ? ({ schoolId, sessionId: selection.sessionId } as never)
      : ("skip" as never)
  ) as SelectorOption[] | undefined;
  const termIsValid = terms?.some((option) => option.id === selection.termId);
  const classes = useQuery(
    "functions/academic/adminSelectors:getAllClasses" as never, { schoolId } as never
  ) as SelectorOption[] | undefined;
  const classIsValid = classes?.some((option) => option.id === selection.classId);
  const students = useQuery(
    "functions/academic/reportCards:getStudentsForReportCardBatch" as never,
    !wrongBranch && sessionIsValid && termIsValid && classIsValid
      ? ({
          schoolId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
        } as never)
      : ("skip" as never)
  ) as StudentOption[] | undefined;
  const hasStudentTuple = Boolean(
    selection.sessionId &&
      selection.termId &&
      selection.classId &&
      selection.studentId
  );
  const studentIsValid = students?.some((student) => student.studentId === selection.studentId);
  const selectionUnavailable = wrongBranch || Boolean(
    (selection.sessionId && sessions && !sessionIsValid) || (selection.termId && terms && !termIsValid) ||
    (selection.classId && classes && !classIsValid) || (selection.studentId && students && !studentIsValid)
  );
  const certificationState = useQuery(
    "functions/academic/reportCards:getStudentReportCardCertificationState" as never,
    hasStudentTuple && studentIsValid
      ? ({
          schoolId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
          studentId: selection.studentId,
        } as never)
      : ("skip" as never)
  ) as
    | {
        drift?: "not_certified" | "current" | "outdated" | "unavailable";
        livePreview?: ReportCardSheetData | null;
        driftUnavailableReason?: string | null;
      }
    | undefined;
  const shouldLoadUncertifiedReport =
    hasStudentTuple && studentIsValid && certificationState?.drift === "not_certified";
  const reportCard = useQuery(
    "functions/academic/reportCards:getStudentReportCard" as never,
    shouldLoadUncertifiedReport
      ? ({
          schoolId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
          studentId: selection.studentId,
        } as never)
      : ("skip" as never)
  ) as ReportCardSheetData | undefined;
  const certifiedLiveUnavailable = Boolean(
    certificationState !== undefined &&
      certificationState.drift !== "not_certified" &&
      !certificationState.livePreview
  );
  const effectiveReportCard: ReportCardSheetData | null | undefined =
    !hasStudentTuple || certificationState === undefined
      ? undefined
      : certificationState.drift === "not_certified"
        ? reportCard
        : certificationState.livePreview ?? null;
  const manualAdjustments = useQuery(
    "functions/academic/reportCardManualAdjustments:listManualAdjustmentsForStudent" as never,
    hasStudentTuple && studentIsValid && effectiveReportCard?.resultCalculationMode === "cumulative_annual"
      ? ({
          schoolId,
          sessionId: selection.sessionId,
          termId: selection.termId,
          classId: selection.classId,
          studentId: selection.studentId,
        } as never)
      : ("skip" as never)
  ) as ManualAdjustmentRecord[] | undefined;
  const saveAdjustments = useMutation(
    "functions/academic/reportCardManualAdjustments:saveManualAdjustmentsBulk" as never
  );

  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [reasonRequiredError, setReasonRequiredError] = useState(false);

  const cumulativeRows = useMemo(() => {
    if (!effectiveReportCard || !manualAdjustments) return [];
    const adjustmentBySubjectId = new Map(
      manualAdjustments.map((adjustment) => [adjustment.subjectId, adjustment] as const)
    );

    return effectiveReportCard.results
      .filter((row) => row.calculationMode === "cumulative_annual")
      .map((row): ResultRow => {
        const auditAdjustment = adjustmentBySubjectId.get(row.subjectId);
        return {
          ...row,
          manualAdjustment:
            row.manualAdjustment && auditAdjustment
              ? { ...row.manualAdjustment, ...auditAdjustment }
              : null,
        };
      });
  }, [manualAdjustments, effectiveReportCard]);
  const selectionKey = JSON.stringify([
    selection.sessionId,
    selection.termId,
    selection.classId,
    selection.studentId,
  ]);
  const seedPayload = useMemo(() => {
    const signature = cumulativeRows
      .map((row) =>
        JSON.stringify({
          subjectId: row.subjectId,
          first: row.firstTermTotal,
          second: row.secondTermTotal,
          current: row.currentTermTotal,
          adjustment: row.manualAdjustment,
        })
      )
      .join("|");
    const seededDrafts = Object.fromEntries(
      cumulativeRows.map((row) => [row.subjectId, seedDraft(row)] as const)
    );
    return JSON.stringify({ selectionKey, signature, drafts: seededDrafts });
  }, [cumulativeRows, selectionKey]);

  useEffect(() => {
    const parsed = JSON.parse(seedPayload) as { drafts: Record<string, Draft> };
    setDrafts(parsed.drafts);
    setReason("");
    setReasonRequiredError(false);
  }, [seedPayload]);

  async function replaceSelection(next: Partial<typeof selection>) {
    if (!await requestDeparture({ kind: "close" })) return;
    appToast.dismiss(SAVE_TOAST_ID);
    setReasonRequiredError(false);
    const params = new URLSearchParams(searchParams.toString());
    params.set("schoolId", schoolId);
    if (wrongBranch) for (const key of ["sessionId", "termId", "classId", "studentId", "returnTo"]) params.delete(key);
    for (const key of ["sessionId", "termId", "classId", "studentId"] as const) {
      if (next[key] === undefined) continue;
      if (next[key]) params.set(key, next[key]!);
      else params.delete(key);
    }
    if (next.sessionId !== undefined) {
      params.delete("termId");
      params.delete("classId");
      params.delete("studentId");
    } else if (next.termId !== undefined) {
      params.delete("classId");
      params.delete("studentId");
    } else if (next.classId !== undefined) {
      params.delete("studentId");
    }
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const changedRows = useMemo(
    () =>
      cumulativeRows.filter((row) => {
        const draft = drafts[row.subjectId];
        return draft ? !sameDraftAsSaved(row, draft) : false;
      }),
    [cumulativeRows, drafts]
  );

  const requestDeparture = useDirtyForm({
    name: "Manual annual adjustments", isDirty: changedRows.length > 0 || !!reason || isSaving,
    discard: () => {
      if (isSaving) throw new Error("Wait for the adjustments to finish saving.");
      setDrafts(Object.fromEntries(cumulativeRows.map((row) => [row.subjectId, seedDraft(row)])));
      setReason("");
    },
  });

  const validationErrors = useMemo(() => {
    const errors: string[] = [];
    for (const row of changedRows) {
      const draft = drafts[row.subjectId];
      if (!draft?.enabled) continue;
      if (draft.includedTerms.length === 0) {
        errors.push(`${row.subjectName}: choose at least one term.`);
        continue;
      }
      const finalText = draft.finalTotalOverride.trim();
      const finalValue = finalText === "" ? null : Number(finalText);
      if (finalValue !== null && (!Number.isFinite(finalValue) || finalValue < 0 || finalValue > 100)) {
        errors.push(`${row.subjectName}: final override must be between 0 and 100.`);
        continue;
      }
      if (finalValue === null && calculateDraftAverage(row, draft) === null) {
        errors.push(`${row.subjectName}: exclude blank terms or enter a final override.`);
      }
    }
    return errors;
  }, [changedRows, drafts]);

  const updateDraft = (subjectId: string, update: Partial<Draft>) => {
    setDrafts((current) => ({
      ...current,
      [subjectId]: { ...current[subjectId], ...update },
    }));
  };

  const toggleTerm = (row: ResultRow, key: TermKey) => {
    const draft = drafts[row.subjectId] ?? seedDraft(row);
    const selected = new Set(draft.includedTerms);
    if (selected.has(key)) selected.delete(key);
    else selected.add(key);
    updateDraft(row.subjectId, {
      enabled: true,
      includedTerms: normalizeTerms([...selected]),
    });
  };

  const applyAvailableTermsToAll = () => {
    setDrafts((current) =>
      Object.fromEntries(
        cumulativeRows.map((row) => [
          row.subjectId,
          {
            ...(current[row.subjectId] ?? seedDraft(row)),
            enabled: true,
            includedTerms: availableTerms(row),
          },
        ])
      )
    );
  };

  const resetAll = () => {
    setDrafts(
      Object.fromEntries(
        cumulativeRows.map((row) => [
          row.subjectId,
          { ...seedDraft(row), enabled: false },
        ])
      )
    );
  };

  const handleScorePaste = (startIndex: number, text: string) => {
    const scores = extractPastedScores(text);
    if (scores.length <= 1) return false;
    setDrafts((current) => {
      const next = { ...current };
      scores.forEach((score, offset) => {
        const row = cumulativeRows[startIndex + offset];
        if (!row) return;
        next[row.subjectId] = {
          ...(next[row.subjectId] ?? seedDraft(row)),
          enabled: true,
          finalTotalOverride: score,
        };
      });
      return next;
    });
    return true;
  };

  const handleSave = async () => {
    if (
      !selection.sessionId ||
      !selection.termId ||
      !selection.classId ||
      !selection.studentId ||
      isSaving
    ) return;
    if (changedRows.length === 0) {
      appToast.error("There are no unsaved adjustments.", { id: SAVE_TOAST_ID });
      return;
    }
    if (!reason.trim()) {
      setReasonRequiredError(true);
      appToast.error("Enter a reason for the adjustments.", { id: SAVE_TOAST_ID });
      return;
    }
    if (validationErrors.length > 0) {
      appToast.error(validationErrors[0], { id: SAVE_TOAST_ID });
      return;
    }

    setIsSaving(true);
    try {
      const result = (await saveAdjustments({
        schoolId,
        sessionId: selection.sessionId,
        termId: selection.termId,
        classId: selection.classId,
        studentId: selection.studentId,
        entries: changedRows.map((row) => {
          const draft = drafts[row.subjectId];
          const finalText = draft.finalTotalOverride.trim();
          return {
            subjectId: row.subjectId,
            reset: !draft.enabled,
            includedTerms: draft.enabled ? draft.includedTerms : [],
            finalTotalOverride:
              draft.enabled && finalText !== "" ? Number(finalText) : null,
            reason: reason.trim(),
          };
        }),
      } as never)) as { created: number; updated: number; reset: number };
      setReason("");
      setReasonRequiredError(false);
      appToast.success(
        `Saved ${result.created + result.updated} adjustment${result.created + result.updated === 1 ? "" : "s"} and reset ${result.reset}.`,
        { id: SAVE_TOAST_ID },
      );
    } catch (error) {
      appToast.error(getUserFacingErrorMessage(error, "Unable to save manual adjustments"), {
        id: SAVE_TOAST_ID,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const scope = [
    students?.find((student) => student.studentId === selection.studentId)?.studentName ?? effectiveReportCard?.student.name,
    classes?.find((option) => option.id === selection.classId)?.name,
    terms?.find((option) => option.id === selection.termId)?.name,
    sessions?.find((option) => option.id === selection.sessionId)?.name,
  ].filter(Boolean).join(" · ");

  return (
    <div className={workspaceContentClass}>
      <PageHeader tone="first-bell" eyebrow="Academics / Report cards" title="Manual annual adjustments"
        description={scope || "Choose which recorded terms count toward a student's annual score."}
        actions={<Link href="/assessments/report-cards" className={workspaceControlClass}>Back to report cards</Link>} />

      <fieldset disabled={isSaving} className="grid min-w-0 gap-3 rounded-xl border border-ui-border bg-ui-surface p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="sr-only">Choose a student for annual adjustments</legend>
        <Selector
          label="Session"
          value={selection.sessionId}
          options={sessions}
          placeholder={sessions ? "Select a session" : "Loading sessions…"}
          onChange={(value) => void replaceSelection({ sessionId: value || null })}
        />
        <Selector
          label="Annual term"
          value={selection.termId}
          options={terms}
          placeholder={!selection.sessionId ? "Choose a session first" : terms ? "Select third term" : "Loading terms…"}
          disabled={!selection.sessionId}
          onChange={(value) => void replaceSelection({ termId: value || null })}
        />
        <Selector
          label="Class"
          value={selection.classId}
          options={classes}
          placeholder={!selection.termId ? "Choose a term first" : classes ? "Select a class" : "Loading classes…"}
          disabled={!selection.termId}
          onChange={(value) => void replaceSelection({ classId: value || null })}
        />
        <Selector
          label="Student"
          value={selection.studentId}
          options={students?.map((student) => ({
            id: student.studentId,
            name: `${student.studentName} · ${student.admissionNumber}`,
          }))}
          placeholder={!selection.classId ? "Choose a class first" : students ? "Select a student" : "Loading students…"}
          disabled={!selection.classId}
          onChange={(value) => void replaceSelection({ studentId: value || null })}
        />
      </fieldset>

      {selectionUnavailable ? (
        <p role="status" className="text-sm text-ui-fg-muted">This selection is not available in the active branch. Choose another session, class, or student.</p>
      ) : !hasStudentTuple ? (
        <p className="text-sm text-ui-fg-muted">Choose a session, annual term, class, and student to see the recorded scores.</p>
      ) : effectiveReportCard === undefined || (effectiveReportCard?.resultCalculationMode === "cumulative_annual" && manualAdjustments === undefined) ? (
        <PageFallback />
      ) : certifiedLiveUnavailable || effectiveReportCard === null ? (
        <WorkspacePanel title="Live scores unavailable for manual adjustment">
          <p role="status" className="p-3.5 text-sm text-ui-fg-muted">
            {certificationState?.driftUnavailableReason ?? "Live scores are unavailable for this certified report."}
          </p>
        </WorkspacePanel>
      ) : effectiveReportCard.resultCalculationMode !== "cumulative_annual" ? (
        <p className="text-sm text-ui-fg-muted">Choose a third term that uses cumulative annual report cards.</p>
      ) : cumulativeRows.length === 0 ? (
        <p className="text-sm text-ui-fg-muted">This student has no subjects that use annual scores in this term.</p>
      ) : (
        <form className="space-y-3 rounded-xl border border-ui-border bg-ui-surface p-3.5 sm:p-5" noValidate
          onSubmit={(event) => { event.preventDefault(); void handleSave(); }}>
          <p className="text-sm text-ui-fg-muted">Adjust the annual score without changing the recorded term scores. A missing score is not a zero.</p>
          <fieldset disabled={isSaving} className="min-w-0 space-y-3">
            <legend className="sr-only">Annual score changes</legend>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={workspaceControlClass} onClick={applyAvailableTermsToAll}>Use available terms</button>
              <button type="button" className={workspaceControlClass} onClick={resetAll}>Reset all</button>
            </div>
            <WorkspacePanel title="Annual subjects">
              <ul className="divide-y divide-ui-border">
                {cumulativeRows.map((row, rowIndex) => {
                  const draft = drafts[row.subjectId] ?? seedDraft(row);
                  const calculated = calculateDraftAverage(row, draft);
                  const saved = row.manualAdjustment;
                  const changed = !sameDraftAsSaved(row, draft);
                  return (
                    <li key={row.subjectId} className="grid gap-3 p-3.5 min-[1000px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] sm:px-5">
                      <div className="min-w-0 space-y-1">
                        <h3 className="break-words text-sm font-bold">{row.subjectName}</h3>
                        <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ui-fg-muted">
                          {TERM_KEYS.map((key) => (
                            <div key={key} className="flex gap-1">
                              <dt>{TERM_LABELS[key]} term:</dt>
                              <dd className="tabular-nums">{valueForTerm(row, key) === null ? "Not recorded" : formatScore(valueForTerm(row, key))}</dd>
                            </div>
                          ))}
                        </dl>
                        {saved && <p className="break-words text-xs text-ui-fg-muted">Saved reason: {saved.reason}</p>}
                        {changed && <p className="text-xs font-semibold text-ui-fg-muted">Unsaved change</p>}
                      </div>
                      <fieldset className="min-w-0 space-y-1">
                        <legend className="mb-1 text-xs font-bold">Terms to include <span className="sr-only">for {row.subjectName}</span></legend>
                        <div className="flex flex-wrap gap-1.5">
                          {TERM_KEYS.map((key) => {
                            const checked = draft.includedTerms.includes(key);
                            const missing = valueForTerm(row, key) === null;
                            return (
                              <button key={key} type="button" onClick={() => toggleTerm(row, key)} aria-pressed={checked}
                                className={checked ? workspacePrimaryClass : workspaceControlClass}
                                aria-label={`${TERM_LABELS[key]} term${missing ? " (not recorded)" : ""}`}>
                                {TERM_LABELS[key]}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-xs text-ui-fg-muted">
                          Calculated: {calculated === null ? "Not available" : formatScore(calculated)} · Divisor: {draft.includedTerms.length}
                        </p>
                      </fieldset>
                      <div className="min-w-0 space-y-2">
                        <label className="grid min-w-0 gap-1 text-xs font-bold">
                          Final score override
                          <input type="number" min={0} max={100} step="0.01" inputMode="decimal" value={draft.finalTotalOverride}
                            onChange={(event) => updateDraft(row.subjectId, { enabled: true, finalTotalOverride: event.target.value })}
                            onPaste={(event) => {
                              if (handleScorePaste(rowIndex, event.clipboardData.getData("text"))) event.preventDefault();
                            }}
                            className={workspaceInputClass} placeholder="Optional" aria-label={`${row.subjectName} final score override`} />
                        </label>
                        <button type="button" className={workspaceControlClass}
                          onClick={() => updateDraft(row.subjectId, { ...seedDraft(row), enabled: !draft.enabled })}
                          aria-label={`${draft.enabled ? (saved ? "Reset" : "Cancel") : "Adjust"} ${row.subjectName}`}>
                          {draft.enabled ? (saved ? "Reset" : "Cancel") : "Adjust"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="border-t border-ui-border px-3.5 py-2 text-xs text-ui-fg-muted sm:px-5">
                Paste a column of scores from a spreadsheet into a final score field to fill the rows below it.
              </p>
            </WorkspacePanel>
            <label className="grid min-w-0 gap-1 text-xs font-bold">
              Reason (required)
              <textarea rows={2} value={reason} onChange={(event) => {
                setReason(event.target.value);
                setReasonRequiredError(false);
              }} maxLength={500} required aria-invalid={reasonRequiredError}
                aria-describedby={reasonRequiredError ? "manual-adjustment-reason-error" : undefined}
                placeholder="Example: Student was absent in first term; average only recorded terms."
                className={`${workspaceInputClass} py-2 aria-[invalid=true]:border-status-error-border`} />
            </label>
          </fieldset>
          <div className="flex flex-col gap-2 border-t border-ui-border pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              {reasonRequiredError && <p id="manual-adjustment-reason-error" role="alert" className="text-sm text-status-error-fg">
                Enter a reason for the adjustments.
              </p>}
              {validationErrors.length > 0 && <p role="alert" className="text-sm text-status-error-fg">{validationErrors[0]}</p>}
            </div>
            <button type="submit" className={workspacePrimaryClass}
              disabled={isSaving || changedRows.length === 0 || validationErrors.length > 0}>
              {isSaving ? "Saving…" : changedRows.length ? `Save ${changedRows.length} change${changedRows.length === 1 ? "" : "s"}` : "Save adjustments"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Selector({ label, value, options, placeholder, disabled = false, onChange }: {
  label: string;
  value: string | null;
  options?: SelectorOption[];
  placeholder: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-xs font-bold">
      {label}
      <select value={value ?? ""} disabled={disabled || !options}
        onChange={(event) => onChange(event.target.value)} className={workspaceInputClass}>
        <option value="">{placeholder}</option>
        {options?.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
  );
}

function PageFallback() {
  return <p role="status" className="text-sm text-ui-fg-muted">Loading annual scores…</p>;
}
