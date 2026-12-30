import { ConvexError, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { formatClassDisplayName, normalizeHumanName } from "@school/shared/name-format";
import { deriveGradeAndRemark, round, type MidtermReportSettings, type ReportReleaseKind } from "@school/shared/exam-recording";
import { deriveAggregatedSubjectResult } from "@school/shared/subject-aggregation";
import {
  deriveCumulativeAnnualResult,
  type CumulativeTermKey, type CumulativeTermTotals,
} from "@school/shared/cumulative-results";
import type { reportCardResultValidator } from "../foundation/reportCardContract";
import { DEFAULT_REPORT_AUTHORITY_TITLE } from "@school/shared/report-authority";
import { getReadableUserName } from "./studentNameCompat";
import { buildExtrasCollectionView, type ReportCardExtraSystemKey } from "./reportCardExtrasModel";
import {
  deriveEffectiveSubjectSelectionIds,
} from "./subjectAggregationSelectionHelpers";
import {
  loadReportCardStudentEvidence, type ReportCardClassPeriod,
} from "./reportCardLiveContext";
import { pickMostRecentDoc } from "./docSelection";
import { getSafeReportImageUrl, getSchoolReportAssetUrls, type ReportImageUrlCache } from "./assetStorageBoundary";

import { resolveMidtermReportSettings } from "./midtermReportSettings";

type Sheet = Infer<typeof reportCardResultValidator>;
export type ReportCardContent = Omit<Sheet, "schoolLogoUrl" | "headTeacherSignatureUrl" | "classTeacherSignatureUrl" | "schoolStampUrl" | "student"> & {
  student: Omit<Sheet["student"], "photoUrl">;
};

export type ReportExtraSystemKeys = ReadonlyMap<string, ReportCardExtraSystemKey | null>;

export function usesGradingBands(report: Pick<ReportCardContent, "releaseKind" | "midtermGradingMode">) {
  return report.releaseKind !== "midterm_ca" || report.midtermGradingMode !== "raw_ca_only";
}

function getReportExtraSystemKeys(view: Awaited<ReturnType<typeof buildExtrasCollectionView>>): ReportExtraSystemKeys {
  const keys = new Map<string, ReportCardExtraSystemKey | null>();
  for (const bundle of view.bundles) {
    for (const section of bundle.sections) {
      for (const field of section.fields) {
        keys.set(JSON.stringify([bundle._id, section.id, field.id]), field.systemKey);
      }
    }
  }
  return keys;
}

function resolveHistoricalSnapshot(
  historicalTotals: Array<{
    termId: Id<"academicTerms">;
    classId: Id<"classes">;
    subjectId: Id<"subjects">;
    total: number;
    updatedAt: number;
    createdAt: number;
  }>,
  termId: Id<"academicTerms">,
  subjectId: Id<"subjects">,
  classId: Id<"classes">
) {
  const matching = historicalTotals.filter(
    (doc) =>
      String(doc.termId) === String(termId) &&
      String(doc.subjectId) === String(subjectId) &&
      String(doc.classId) === String(classId)
  );

  const latest = pickMostRecentDoc(matching);
  return latest?.total ?? null;
}

function buildCumulativeResult(args: {
  subject: {
    _id: Id<"subjects">;
    name: string;
    code: string;
  };
  currentRecord: {
    ca1: number;
    ca2: number;
    ca3: number;
    examScaledScore: number;
    total: number;
    gradeLetter: string;
    remark: string;
  } | null;
  firstTermTotal: number | null;
  secondTermTotal: number | null;
  gradingBands: Parameters<typeof deriveGradeAndRemark>[1];
  manualAdjustment?: {
    includedTerms: CumulativeTermKey[];
    finalTotalOverride?: number;
  } | null;
}) {
  const currentBase = args.currentRecord
    ? buildRecordedResult(args.subject, args.currentRecord, args.gradingBands)
    : buildPendingResult(args.subject);

  const totals: CumulativeTermTotals = {
    first: args.firstTermTotal,
    second: args.secondTermTotal,
    current: args.currentRecord?.total ?? null,
  };
  const cumulative = deriveCumulativeAnnualResult({
    totals,
    gradingBands: args.gradingBands,
    ...(args.manualAdjustment
      ? {
          includedTerms: args.manualAdjustment.includedTerms,
          finalTotalOverride:
            args.manualAdjustment.finalTotalOverride ?? null,
        }
      : {}),
  });

  return {
    ...currentBase,
    calculationMode: "cumulative_annual" as const,
    currentTermTotal: args.currentRecord?.total ?? null,
    firstTermTotal: args.firstTermTotal,
    secondTermTotal: args.secondTermTotal,
    annualAverage: cumulative.annualAverage,
    isCumulativeComplete: cumulative.isComplete,
    missingHistoricalTerms: cumulative.missingTerms,
    manualAdjustment: args.manualAdjustment
      ? {
          includedTerms: args.manualAdjustment.includedTerms,
          divisor: cumulative.divisor,
          computedAverage: cumulative.computedAverage,
          finalTotalOverride:
            args.manualAdjustment.finalTotalOverride ?? null,
        }
      : null,
    total: cumulative.annualAverage ?? currentBase.total,
    gradeLetter: cumulative.gradeLetter ?? currentBase.gradeLetter,
    remark: cumulative.remark ?? currentBase.remark,
    isRecorded: cumulative.isComplete ? true : currentBase.isRecorded,
  };
}

function buildPendingResult(subject: {
  _id: Id<"subjects">;
  name: string;
  code: string;
}) {
  return {
    subjectId: subject._id,
    subjectName: normalizeHumanName(subject.name),
    subjectCode: subject.code,
    ca1: 0,
    ca2: 0,
    ca3: 0,
    examScore: 0,
    total: 0,
    gradeLetter: "-",
    remark: "Pending",
    isRecorded: false,
    calculationMode: "standalone" as const,
    currentTermTotal: null,
    firstTermTotal: null,
    secondTermTotal: null,
    annualAverage: null,
    isCumulativeComplete: false,
    missingHistoricalTerms: ["current"] as Array<"first" | "second" | "current">,
    manualAdjustment: null,
  };
}

function buildRecordedResult(subject: {
  _id: Id<"subjects">;
  name: string;
  code: string;
}, record: {
  ca1: number;
  ca2: number;
  ca3: number;
  examScaledScore: number;
  total: number;
  gradeLetter: string;
  remark: string;
}, gradingBands: Parameters<typeof deriveGradeAndRemark>[1]) {
  const grade = gradingBands.length > 0
    ? deriveGradeAndRemark(record.total, gradingBands)
    : { gradeLetter: record.gradeLetter, remark: record.remark };
  return {
    subjectId: subject._id,
    subjectName: normalizeHumanName(subject.name),
    subjectCode: subject.code,
    ca1: record.ca1,
    ca2: record.ca2,
    ca3: record.ca3,
    examScore: record.examScaledScore,
    total: record.total,
    gradeLetter: grade.gradeLetter,
    remark: grade.remark,
    isRecorded: true,
    calculationMode: "standalone" as const,
    currentTermTotal: record.total,
    firstTermTotal: null,
    secondTermTotal: null,
    annualAverage: null,
    isCumulativeComplete: false,
    missingHistoricalTerms: [],
    manualAdjustment: null,
  };
}

function midtermResult(
  subject: Pick<Doc<"subjects">, "_id" | "name" | "code">,
  scores: Pick<Doc<"assessmentRecords">, "ca1" | "ca2" | "ca3"> | undefined,
  settings: MidtermReportSettings,
  caMax: number,
  bands: Parameters<typeof deriveGradeAndRemark>[1],
): Sheet["results"][number] {
  const pending = buildPendingResult(subject);
  const caEarned = round(settings.includedCaSlots.reduce((sum, slot) => sum + (scores?.[slot] ?? 0), 0), 2);
  const scaledPercentage = scores && settings.midtermGradingMode === "scaled_100" ? round(caEarned / caMax * 100, 2) : null;
  const total = scaledPercentage ?? caEarned;
  return {
    ...pending, caEarned, caMax, scaledPercentage,
    ca1: settings.includedCaSlots.includes("ca1") ? scores?.ca1 ?? null : null,
    ca2: settings.includedCaSlots.includes("ca2") ? scores?.ca2 ?? null : null,
    ca3: settings.includedCaSlots.includes("ca3") ? scores?.ca3 ?? null : null,
    examScore: null, total, isRecorded: scores !== undefined, currentTermTotal: scores ? total : null,
    missingHistoricalTerms: scores ? [] : pending.missingHistoricalTerms,
    ...(scores ? scaledPercentage !== null ? deriveGradeAndRemark(scaledPercentage, bands) : { remark: "" } : {}),
  };
}

export async function calculateLiveReportCard(
  ctx: QueryCtx,
  context: ReportCardClassPeriod,
  student: Doc<"students">,
  evidence?: Awaited<ReturnType<typeof loadReportCardStudentEvidence>> & {
    studentUser?: Doc<"users"> | null;
    historicalEnrollment?: Pick<Doc<"historicalReportEnrollments">, "subjectIds" | "recordedGrades">;
  },
  releaseKind?: ReportReleaseKind,
) {
  const { school, session, term, classDoc, classSubjectDocs, settings, activeGradingBands,
    gradingPolicy, effectiveTermSettings, aggregations, sessionTerms, classTeacher, classExtras, getSubject,
  } = context;
  const midterm = releaseKind === "midterm_ca" ? resolveMidtermReportSettings(term, settings.policy) : null;
  const useCumulativeAnnualMode = !midterm && context.useCumulativeAnnualMode;
  const resultCalculationMode = midterm ? "standalone" : effectiveTermSettings.resultCalculationMode;
  if (midterm && !midterm.includedCaSlots.length) throw new ConvexError("Set up an active CA slot before preparing a midterm report");
  const reportCardClassId = classDoc._id;
  const selected = {
    schoolId: school._id, classId: reportCardClassId, studentId: student._id,
    sessionId: session._id, termId: term._id,
  };
  const [{ allSessionRecords, sessionSelectionDocs }, studentUser, reportCardComment, extrasView,
    aggregationOptOuts, historicalTermTotals, manualAdjustments] = await Promise.all([
    evidence ?? loadReportCardStudentEvidence(ctx, context, student._id),
    evidence?.studentUser === undefined ? ctx.db.get(student.userId) : evidence.studentUser,
    ctx.db.query("reportCardComments")
      .withIndex("by_student_session_term", q => q.eq("studentId", student._id)
        .eq("sessionId", session._id).eq("termId", term._id))
      .collect().then(rows => pickMostRecentDoc(rows.filter(row => row.schoolId === school._id))),
    buildExtrasCollectionView(ctx, selected, effectiveTermSettings, classExtras),
    ctx.db.query("studentSubjectAggregationOptOuts")
      .withIndex("by_student_class_session", q => q.eq("studentId", student._id)
        .eq("classId", reportCardClassId).eq("sessionId", session._id)).collect(),
    useCumulativeAnnualMode ? ctx.db.query("historicalTermTotals")
      .withIndex("by_student_and_session", q => q.eq("schoolId", school._id)
        .eq("studentId", student._id).eq("sessionId", session._id)).collect() : [],
    useCumulativeAnnualMode ? ctx.db.query("reportCardManualAdjustments")
      .withIndex("by_student_and_report_term", q => q.eq("schoolId", school._id)
        .eq("studentId", student._id).eq("sessionId", session._id).eq("termId", term._id)).take(500) : [],
  ]);
  const studentName = getReadableUserName(studentUser);
  const classTeacherName = getReadableUserName(classTeacher);

  const selectionDocsForClass = sessionSelectionDocs.filter(
    (selection) => String(selection.classId) === String(reportCardClassId)
  );
  const inactive = new Set(classSubjectDocs.filter(row => row.schoolId === school._id && row.inactive).map(row => row.subjectId));
  // Retiring an offering must not hide a student's existing scores from reports.
  const recorded = new Set([...allSessionRecords, ...historicalTermTotals, ...manualAdjustments]
    .filter(row => row.classId === reportCardClassId && (row.termId === term._id || useCumulativeAnnualMode))
    .map(row => row.subjectId));
  const explicitSubjectIds = (selectionDocsForClass.length > 0 ? selectionDocsForClass : classSubjectDocs)
    .filter(row => !inactive.has(row.subjectId) || recorded.has(row.subjectId))
    .map(row => String(row.subjectId));
  const historicalEnrollment = evidence?.historicalEnrollment;
  const effectiveSubjectIds = historicalEnrollment ? new Set(historicalEnrollment.subjectIds.map(String)) : deriveEffectiveSubjectSelectionIds({
    explicitSubjectIds,
    aggregations,
    optOutAggregationIds: aggregationOptOuts.map((optOut) =>
      String(optOut.aggregationId)
    ),
  });
  // Student subject selections (or the class offering fallback) are the source of
  // truth for report-card rows. Historical assessment records must not re-add a
  // subject after it has been unchecked or removed from the class blueprint.
  const subjectIds = new Set<string>(effectiveSubjectIds);

  if (subjectIds.size === 0) {
    throw new ConvexError(
      "No subjects are configured for this student in the selected session"
    );
  }

  const subjects = (
    await Promise.all(
      Array.from(subjectIds).map((subjectId) =>
        getSubject(subjectId as Id<"subjects">)
      )
    )
  ).filter(
    (
      subject
    ): subject is Exclude<typeof subject, null> =>
      subject !== null && subject.schoolId === school._id
  );

  if (subjects.length === 0) {
    throw new ConvexError("No subjects found for this report card");
  }

  const recordsBySubjectId = new Map(
    allSessionRecords.filter(record => record.termId === term._id && record.classId === reportCardClassId)
      .map(record => [record.subjectId, record] as const)
  );
  const sessionRecordsByTermAndSubject = new Map<string, Doc<"assessmentRecords">>(
    allSessionRecords
      .filter((record) => String(record.classId) === String(reportCardClassId))
      .map((record) => [
        `${String(record.termId)}:${String(record.subjectId)}`,
        record,
      ])
  );
  const subjectsById = new Map<Id<"subjects">, (typeof subjects)[number]>(
    subjects.map((subject) => [subject._id, subject] as const)
  );
  const assessmentConfig = {
    ca1Max: !midterm || midterm.includedCaSlots.includes("ca1") ? settings.policy.ca1Max : 0,
    ca2Max: !midterm || midterm.includedCaSlots.includes("ca2") ? settings.policy.ca2Max : 0,
    ca3Max: !midterm || midterm.includedCaSlots.includes("ca3") ? settings.policy.ca3Max : 0,
    examMax: midterm ? 0 : settings.policy.examContributionMax,
    examRawMax: midterm ? 0 : settings.policy.examRawMax,
  };
  const caMax = assessmentConfig.ca1Max + assessmentConfig.ca2Max + assessmentConfig.ca3Max;
  const firstTermId = sessionTerms[0]?._id;
  const secondTermId = sessionTerms[1]?._id;
  const manualAdjustmentBySubjectId = new Map<
    string,
    Doc<"reportCardManualAdjustments">
  >(
    manualAdjustments
      .filter(
        (adjustment) =>
          String(adjustment.classId) === String(reportCardClassId)
      )
      .map((adjustment) => [String(adjustment.subjectId), adjustment] as const)
  );
  // Recovered offerings are term-specific. Today's aggregation rules are not historical evidence.
  const effectiveAggregations = historicalEnrollment ? [] : aggregations.filter((aggregation) =>
    effectiveSubjectIds.has(String(aggregation.umbrellaSubjectId))
  );
  const aggregatedUmbrellaIds = new Set(
    effectiveAggregations.map((aggregation) => String(aggregation.umbrellaSubjectId))
  );
  const aggregatedComponentIds = new Set(
    effectiveAggregations.flatMap((aggregation) =>
      aggregation.components.map((component) =>
        String(component.componentSubjectId)
      )
    )
  );

  const standaloneResults = subjects
    .filter(
      (subject) =>
        !aggregatedUmbrellaIds.has(String(subject._id)) &&
        !aggregatedComponentIds.has(String(subject._id))
    )
    .map((subject) => {
      const record = recordsBySubjectId.get(subject._id) ?? null;
      if (midterm) return midtermResult(subject, record ?? undefined, midterm, caMax, activeGradingBands);

      if (!useCumulativeAnnualMode || !firstTermId || !secondTermId) {
        const reviewedGrade = historicalEnrollment?.recordedGrades.find(grade => grade.subjectId === subject._id);
        return record
          ? buildRecordedResult(subject, record, reviewedGrade ? [] : activeGradingBands)
          : buildPendingResult(subject);
      }

      const firstTermRecord = sessionRecordsByTermAndSubject.get(
        `${String(firstTermId)}:${String(subject._id)}`
      );
      const secondTermRecord = sessionRecordsByTermAndSubject.get(
        `${String(secondTermId)}:${String(subject._id)}`
      );

      const firstTermTotal = firstTermRecord?.total ??
        resolveHistoricalSnapshot(historicalTermTotals, firstTermId, subject._id, reportCardClassId);
      const secondTermTotal = secondTermRecord?.total ??
        resolveHistoricalSnapshot(historicalTermTotals, secondTermId, subject._id, reportCardClassId);

      return buildCumulativeResult({
        subject,
        currentRecord: record,
        firstTermTotal,
        secondTermTotal,
        gradingBands: activeGradingBands,
        manualAdjustment:
          manualAdjustmentBySubjectId.get(String(subject._id)) ?? null,
      });
    });

  const aggregatedResults = effectiveAggregations
    .map((aggregation) => {
      const umbrellaSubject = subjectsById.get(aggregation.umbrellaSubjectId);
      if (!umbrellaSubject) {
        return null;
      }

      if (midterm) {
        const components = aggregation.components.map(component => ({
          component, record: recordsBySubjectId.get(component.componentSubjectId),
        }));
        const pendingComponentSubjects = components.filter(({ record }) => !record).map(({ component }) => ({
          subjectId: component.componentSubjectId,
          subjectName: normalizeHumanName(subjectsById.get(component.componentSubjectId)?.name ?? "Component subject"),
        }));
        // Keep relative contribution weights, but express each CA slot on its
        // own configured scale. Full-term raw maxima and exam weights do not apply.
        const weight = (component: typeof aggregation.components[number]) =>
          aggregation.strategy === "fixed_contribution" ? component.contributionMax ?? 0 : 1;
        const totalWeight = components.reduce((sum, { component }) => sum + weight(component), 0);
        const average = (slot: "ca1" | "ca2" | "ca3") => round(components.reduce((sum, { component, record }) =>
          sum + (record?.[slot] ?? 0) * weight(component), 0) / totalWeight, 2);
        const scores = pendingComponentSubjects.length || totalWeight <= 0 ? undefined
          : { ca1: average("ca1"), ca2: average("ca2"), ca3: average("ca3") };
        return {
          ...midtermResult(umbrellaSubject, scores, midterm, caMax, activeGradingBands),
          ...(pendingComponentSubjects.length ? { pendingComponentSubjects } : {}),
        };
      }

      const deriveForTerm = (termId: Id<"academicTerms">) =>
        deriveAggregatedSubjectResult({
          strategy: aggregation.strategy,
          assessmentConfig,
          gradingBands: activeGradingBands,
          components: aggregation.components.map((component) => {
            const componentRecord = sessionRecordsByTermAndSubject.get(
              `${String(termId)}:${String(component.componentSubjectId)}`
            );
            return {
              subjectId: String(component.componentSubjectId),
              ca1: componentRecord?.ca1 ?? null,
              ca2: componentRecord?.ca2 ?? null,
              ca3: componentRecord?.ca3 ?? null,
              examScore: componentRecord?.examScaledScore ?? null,
              total: componentRecord?.total ?? null,
              rawMax: component.rawMaxOverride ?? 100,
              contributionMax: component.contributionMax,
            };
          }),
        });

      const derived = deriveForTerm(term._id);
      const pendingComponentSubjects = !derived.isRecorded
        ? aggregation.components
            .filter((component) => {
              const componentRecord = sessionRecordsByTermAndSubject.get(
                `${String(term._id)}:${String(component.componentSubjectId)}`
              );
              return !(
                typeof componentRecord?.total === "number" &&
                typeof componentRecord?.ca1 === "number" &&
                typeof componentRecord?.ca2 === "number" &&
                typeof componentRecord?.ca3 === "number" &&
                typeof componentRecord?.examScaledScore === "number"
              );
            })
            .map((component) => {
              const componentSubject = subjectsById.get(
                component.componentSubjectId
              );
              return {
                subjectId: component.componentSubjectId,
                subjectName: componentSubject
                  ? normalizeHumanName(componentSubject.name)
                  : "Component subject",
              };
            })
            .sort((a, b) => a.subjectName.localeCompare(b.subjectName))
        : [];
      if (!useCumulativeAnnualMode || !firstTermId || !secondTermId) {
        return {
          subjectId: umbrellaSubject._id,
          subjectName: normalizeHumanName(umbrellaSubject.name),
          subjectCode: umbrellaSubject.code,
          ca1: derived.ca1,
          ca2: derived.ca2,
          ca3: derived.ca3,
          examScore: derived.examScore,
          total: derived.total,
          gradeLetter: derived.gradeLetter,
          remark: derived.remark,
          isRecorded: derived.isRecorded,
          ...(pendingComponentSubjects.length > 0
            ? { pendingComponentSubjects }
            : {}),
          calculationMode: "standalone" as const,
          currentTermTotal: derived.total,
          firstTermTotal: null,
          secondTermTotal: null,
          annualAverage: null,
          isCumulativeComplete: false,
          missingHistoricalTerms: [],
          manualAdjustment: null,
        };
      }

      const firstTermUmbrellaRecord = sessionRecordsByTermAndSubject.get(
        `${String(firstTermId)}:${String(umbrellaSubject._id)}`
      );
      const secondTermUmbrellaRecord = sessionRecordsByTermAndSubject.get(
        `${String(secondTermId)}:${String(umbrellaSubject._id)}`
      );
      const firstTermDerived = deriveForTerm(firstTermId);
      const secondTermDerived = deriveForTerm(secondTermId);
      const firstTermTotal =
        firstTermUmbrellaRecord?.total ??
        (firstTermDerived.isRecorded ? firstTermDerived.total : null) ??
        resolveHistoricalSnapshot(
          historicalTermTotals,
          firstTermId,
          umbrellaSubject._id,
          reportCardClassId
        );
      const secondTermTotal =
        secondTermUmbrellaRecord?.total ??
        (secondTermDerived.isRecorded ? secondTermDerived.total : null) ??
        resolveHistoricalSnapshot(
          historicalTermTotals,
          secondTermId,
          umbrellaSubject._id,
          reportCardClassId
        );

      const cumulativeResult = buildCumulativeResult({
        subject: umbrellaSubject,
        currentRecord: derived.isRecorded
          ? {
              ca1: derived.ca1,
              ca2: derived.ca2,
              ca3: derived.ca3,
              examScaledScore: derived.examScore,
              total: derived.total,
              gradeLetter: derived.gradeLetter,
              remark: derived.remark,
            }
          : null,
        firstTermTotal,
        secondTermTotal,
        gradingBands: activeGradingBands,
        manualAdjustment:
          manualAdjustmentBySubjectId.get(String(umbrellaSubject._id)) ?? null,
      });
      return {
        ...cumulativeResult,
        ...(!cumulativeResult.isRecorded && pendingComponentSubjects.length > 0
          ? { pendingComponentSubjects }
          : {}),
      };
    })
    .filter(
      (result): result is NonNullable<typeof result> => result !== null
    );

  const results = [...standaloneResults, ...aggregatedResults].sort((a, b) =>
    a.subjectName.localeCompare(b.subjectName)
  );

  const totalScore = results.reduce((sum, result) => sum + result.total, 0);
  const recordedSubjects = results.filter((result) => result.isRecorded).length;

  const report: ReportCardContent = {
    ...(midterm ? { ...midterm, releaseKind: "midterm_ca" as const, excludesFinalExam: true } : {}),
    ...(midterm?.midtermGradingMode === "raw_ca_only" ? {} : { gradingPolicy }),
    schoolName: normalizeHumanName(school.name),
    headTeacherName: school.headTeacherName ?? null,
    reportAuthorityTitle: school.reportAuthorityTitle?.trim() || DEFAULT_REPORT_AUTHORITY_TITLE,
    templateId: school.reportCardTemplateId ?? "classic",
    schoolAddress: school.address ?? null,
    schoolContact: [school.contactPhone, school.contactEmail].filter(Boolean).join(" • ") || null,
    schoolMotto: school.motto ?? null,
    theme: {
      primaryColor: school.theme?.primaryColor || "#0f172a",
      accentColor: school.theme?.accentColor || "#d97706",
    },
    sessionName: normalizeHumanName(session.name),
    termName: normalizeHumanName(term.name),
    classId: reportCardClassId,
    className: formatClassDisplayName(classDoc),
    generatedAt: Date.now(),
    assessmentConfig,
    sessionScoringPolicyVersion: settings.version,
    resultCalculationMode,
    student: {
      _id: student._id,
      name: studentName.displayName || "Unnamed Student",
      displayName: studentName.displayName || "Unnamed Student",
      firstName: studentName.firstName,
      lastName: studentName.lastName,
      admissionNumber: student.admissionNumber,
      gender: student.gender ?? null,
      dateOfBirth: student.dateOfBirth ?? null,
      guardianName: student.guardianName ?? null,
      guardianPhone: student.guardianPhone ?? null,
      address: student.address ?? null,
      houseName: student.houseName
        ? normalizeHumanName(student.houseName)
        : null,
      nextTermBegins: effectiveTermSettings.nextTermBegins,
    },
    summary: {
      totalSubjects: results.length,
      recordedSubjects,
      pendingSubjects: results.length - recordedSubjects,
      averageScore: results.length > 0 ? totalScore / results.length : null,
      totalScore,
    },
    results,
    extras: extrasView.printableBundles,
    classTeacherName:
      classTeacher && classTeacher._id !== student.userId
        ? classTeacherName.displayName || null
        : null,
    classTeacherComment: reportCardComment?.classTeacherComment ?? null,
    headTeacherComment: reportCardComment?.headTeacherComment ?? null,
  };
  return {
    report, extraSystemKeys: getReportExtraSystemKeys(extrasView),
    classTeacherSignatureStorageId: classTeacher?._id !== student.userId ? classTeacher?.signatureStorageId : undefined,
  };
}

export type ReportCardAssets = Pick<Doc<"issuedReportCards">,
  "schoolLogoStorageId" | "headTeacherSignatureStorageId" | "classTeacherSignatureStorageId" | "schoolStampStorageId" | "studentPhotoStorageId">;

export async function hydrateReportCard(
  ctx: QueryCtx, schoolId: Id<"schools">, report: ReportCardContent,
  assets: ReportCardAssets, cache?: ReportImageUrlCache,
): Promise<Sheet> {
  const [schoolLogoUrl, photoUrl, reportAssetUrls, classTeacherSignatureUrl] = await Promise.all([
    getSafeReportImageUrl(ctx, assets.schoolLogoStorageId, undefined, cache),
    getSafeReportImageUrl(ctx, assets.studentPhotoStorageId, undefined, cache),
    getSchoolReportAssetUrls(ctx, schoolId, assets, cache),
    getSafeReportImageUrl(ctx, assets.classTeacherSignatureStorageId, { schoolId, kind: "class_teacher_signature" }, cache),
  ]);
  return { ...report, reportAuthorityTitle: report.reportAuthorityTitle ?? DEFAULT_REPORT_AUTHORITY_TITLE,
    ...reportAssetUrls, classTeacherSignatureUrl, schoolLogoUrl, student: { ...report.student, photoUrl } };
}
