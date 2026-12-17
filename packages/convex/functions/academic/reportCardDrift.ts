import { v } from "convex/values";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { inferLegacySystemKey } from "./reportCardExtrasModel";
import type { ReportCardContent, ReportExtraSystemKeys } from "./reportCardLive";

export const changedAreaValidator = v.union(
  v.literal("scores"), v.literal("subjects"), v.literal("manual_adjustments"),
  v.literal("comments"), v.literal("extras"), v.literal("attendance"),
  v.literal("grading_policy"), v.literal("scoring_policy"), v.literal("term_settings"),
  v.literal("student_details"), v.literal("presentation"),
);
export type ChangedArea = (typeof changedAreaValidator)["type"];

function projectReport(
  report: ReportCardContent, extraSystemKeys: ReportExtraSystemKeys,
) {
  const { student, gradingPolicy, assessmentConfig } = report;
  const rows = report.results.map(row => ({
    id: row.subjectId,
    subject: [row.subjectName, row.subjectCode],
    inputs: [row.ca1, row.ca2, row.ca3, row.examScore, row.currentTermTotal, row.firstTermTotal, row.secondTermTotal],
    calculated: [row.total, row.annualAverage, row.isRecorded, row.isCumulativeComplete,
      row.calculationMode, row.missingHistoricalTerms, row.pendingComponentSubjects?.map(subject =>
        [subject.subjectId, subject.subjectName]) ?? []],
    adjustment: row.manualAdjustment ? [row.manualAdjustment.includedTerms.slice().sort(),
      row.manualAdjustment.divisor, row.manualAdjustment.finalTotalOverride ?? null] : null,
    adjustmentOutput: row.manualAdjustment?.computedAverage ?? null,
    grade: [row.gradeLetter, row.remark],
  })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const attendance: Array<[string, string | null]> = [];
  const termExtraValues: Array<[string, string | null]> = [];
  const extras = report.extras.map(bundle => [bundle.bundleId, bundle.bundleName,
    bundle.sections.map(section => [section.sectionId, section.sectionLabel,
      section.items.map(field => {
        const key = JSON.stringify([bundle.bundleId, section.sectionId, field.fieldId]);
        const systemKey = extraSystemKeys.has(key) ? extraSystemKeys.get(key) : inferLegacySystemKey(field.label);
        if (systemKey === "next_term_begins") termExtraValues.push([key, field.printValue]);
        else if (systemKey) attendance.push([key, field.printValue]);
        return [field.fieldId, field.label, field.type, systemKey ? null : field.printValue];
      }),
    ]),
  ]);
  return {
    rows,
    comments: [report.classTeacherComment?.trim() || null, report.headTeacherComment?.trim() || null],
    extras,
    attendance,
    // Versions identify saves, not content. Re-saving or reverting identical bands
    // or assessment limits does not by itself require a replacement snapshot.
    grading_policy: gradingPolicy ? [gradingPolicy.source === "historical_missing" ? "historical_missing" : "policy",
      gradingPolicy.bands.slice().sort((a, b) => a.minScore - b.minScore).map(band =>
        [band.gradeLetter, band.minScore, band.maxScore, band.remark, band.colorHex || null])] : null,
    scoring_policy: [assessmentConfig.ca1Max, assessmentConfig.ca2Max, assessmentConfig.ca3Max,
      assessmentConfig.examMax, assessmentConfig.examRawMax ?? assessmentConfig.examMax],
    term_settings: [report.sessionName, report.termName, report.resultCalculationMode, student.nextTermBegins, termExtraValues,
      ...(report.releaseKind === "midterm_ca" ? [report.releaseKind, report.includedCaSlots, report.midtermGradingMode,
        report.reportTitle, report.reportSubtitle ?? null] : [])],
    student_details: [student._id, student.name, student.displayName, student.firstName, student.lastName,
      student.admissionNumber, student.gender, student.dateOfBirth, student.guardianName, student.guardianPhone,
      student.address, student.houseName, report.classId, report.className],
    // Replacing a sign-off image is not a correction to an already issued report.
    presentation: [report.templateId ?? "classic", report.schoolName, report.schoolAddress ?? null,
      report.schoolContact ?? null, report.schoolMotto ?? null, report.headTeacherName ?? null, report.classTeacherName,
      report.theme?.primaryColor || "#0f172a", report.theme?.accentColor || "#d97706",
      ...(report.reportAuthorityTitle && report.reportAuthorityTitle !== DEFAULT_REPORT_AUTHORITY_TITLE ? [report.reportAuthorityTitle] : [])],
  };
}

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

export async function compareReportCardDrift(
  issued: ReportCardContent,
  live: ReportCardContent,
  { extraSystemKeys = new Map() }: { extraSystemKeys?: ReportExtraSystemKeys } = {},
) {
  const previous = projectReport(issued, extraSystemKeys);
  const current = projectReport(live, extraSystemKeys);
  const previousRows = new Map(previous.rows.map(row => [row.id, row]));
  let scoresChanged = false;
  let adjustmentsChanged = false;
  let gradeOutputChanged = false;
  for (const row of current.rows) {
    const prior = previousRows.get(row.id);
    if (!prior) continue;
    const inputChanged = differs(prior.inputs, row.inputs);
    const adjustmentChanged = differs(prior.adjustment, row.adjustment);
    const scoreChanged = inputChanged || (!adjustmentChanged &&
      (differs(prior.calculated, row.calculated) || differs(prior.adjustmentOutput, row.adjustmentOutput)));
    scoresChanged ||= scoreChanged;
    adjustmentsChanged ||= adjustmentChanged;
    gradeOutputChanged ||= !scoreChanged && !adjustmentChanged && differs(prior.grade, row.grade);
  }
  const subjectDetails = (rows: typeof current.rows) => rows.map(row => [row.id, row.subject]);
  const changed: Record<ChangedArea, boolean> = {
    scores: scoresChanged,
    subjects: differs(subjectDetails(previous.rows), subjectDetails(current.rows)),
    manual_adjustments: adjustmentsChanged,
    comments: differs(previous.comments, current.comments),
    extras: differs(previous.extras, current.extras),
    attendance: differs(previous.attendance, current.attendance),
    grading_policy: gradeOutputChanged || differs(previous.grading_policy, current.grading_policy),
    scoring_policy: differs(previous.scoring_policy, current.scoring_policy),
    term_settings: differs(previous.term_settings, current.term_settings),
    student_details: differs(previous.student_details, current.student_details),
    presentation: differs(previous.presentation, current.presentation),
  };
  const changedAreas = changedAreaValidator.members.map(area => area.value).filter(area => changed[area]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(current)));
  const liveReviewedKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return { drift: changedAreas.length ? "outdated" as const : "current" as const, changedAreas, liveReviewedKey };
}
