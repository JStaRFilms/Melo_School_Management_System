import { DEFAULT_REPORT_AUTHORITY_TITLE } from "../report-authority";
import type { ReportCardSheetData } from "../components/ReportCardSheet";

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, ordered(item)]),
    );
  }
  return value;
}

/** Compare reviewed content, excluding volatile generation time and signed media URLs. Not an authorization token. */
export function reportCardReviewKey(report: ReportCardSheetData, format: "current" | "legacy-admin" = "current"): string {
  const {
    generatedAt: _generatedAt,
    schoolLogoUrl: _schoolLogoUrl,
    headTeacherSignatureUrl: _headTeacherSignatureUrl,
    classTeacherSignatureUrl: _classTeacherSignatureUrl,
    schoolStampUrl: _schoolStampUrl,
    student,
    reportAuthorityTitle,
    ...content
  } = report;
  let studentContent: Omit<
    NonNullable<ReportCardSheetData["student"]>,
    "photoUrl"
  > | null = null;
  if (student) {
    const { photoUrl: _photoUrl, ...safeStudent } = student;
    studentContent = safeStudent;
  }
  // Production Admin predates the exclusions for the class signature and default title.
  if (format === "legacy-admin") {
    return JSON.stringify(ordered({ ...content, student: studentContent, reportAuthorityTitle,
      classTeacherSignatureUrl: report.classTeacherSignatureUrl }));
  }
  return JSON.stringify(ordered({ ...content, student: studentContent,
    ...(reportAuthorityTitle && reportAuthorityTitle !== DEFAULT_REPORT_AUTHORITY_TITLE ? { reportAuthorityTitle } : {}),
  }));
}
