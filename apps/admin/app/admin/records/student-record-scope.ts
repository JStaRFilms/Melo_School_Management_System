import { getAdminWorkspaceAccess, hasEffectiveCapability, type WorkspaceAccessSummary } from "@school/shared";
import type { ReportReleaseKind } from "@school/shared/exam-recording";
import type { Id } from "@school/convex/_generated/dataModel";
import { recordProfileHref } from "@/admin-record-links";

export const studentRecordTabs = [
  { value: "overview", label: "Overview" }, { value: "fees", label: "Fees" },
  { value: "results", label: "Academics" }, { value: "attendance", label: "Attendance" },
] as const;
export type StudentRecordTab = typeof studentRecordTabs[number]["value"];
export const studentDrawerDefaults = { students: "overview", collections: "fees", reports: "results" } as const;
export type StudentDrawerContext = keyof typeof studentDrawerDefaults;
export type StudentScope = { schoolId: Id<"schools">; studentId: Id<"students"> };
export type StudentPeriod = { sessionId: Id<"academicSessions">; termId: Id<"academicTerms"> };
export type StudentPeriodSelection = { sessionId?: string; termId?: string; classId?: string };
export type StudentReportContext = { href: string; releaseKind?: ReportReleaseKind; onOpen?: () => void };

export function studentRecordPermissions(access?: WorkspaceAccessSummary, collectionsAvailable = false) {
  const enrollment = hasEffectiveCapability(access, "enrollment.intakes.manage");
  const reports = hasEffectiveCapability(access, "academic.report_cards.preview");
  const fees = collectionsAvailable && hasEffectiveCapability(access, "finance.reports.view");
  return { enrollment, reports, tabs: studentRecordTabs.filter(tab => tab.value === "overview" || (tab.value === "fees" ? fees : enrollment || reports)) };
}

export function authorizedStudentProfileHref(access: WorkspaceAccessSummary | undefined, hasSelectedSchool: boolean, params: Record<string, string>) {
  const href = recordProfileHref("student", params);
  return getAdminWorkspaceAccess(href.split("?")[0], access, hasSelectedSchool).state === "allowed" ? href : undefined;
}

export function studentPeriodParams(selection: StudentPeriodSelection): Record<string, string> {
  return {
    ...(selection.classId && { classId: selection.classId }),
    ...(selection.sessionId && { sessionId: selection.sessionId }),
    ...(selection.termId !== undefined && { termId: selection.termId }),
  };
}

export function studentReportHref(scope: StudentScope, period: StudentPeriod, classId: string, releaseKind?: ReportReleaseKind) {
  return `/assessments/report-cards?${new URLSearchParams({ ...scope, ...period, classId, ...(releaseKind && { releaseKind }) })}`;
}
