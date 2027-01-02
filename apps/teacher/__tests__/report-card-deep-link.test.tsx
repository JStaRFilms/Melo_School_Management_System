// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TeacherReportCardPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({
  mode: "graded" as "graded" | "narrative",
  schoolId: "school-default",
  releaseKind: "full_term",
  selectedSchoolId: null as string | null,
  extrasHref: undefined as string | undefined,
  calls: [] as Array<{ name: string; args: unknown }>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/assessments/report-cards",
  useSearchParams: () => new URLSearchParams(`studentId=student&sessionId=session&termId=term&releaseKind=${state.releaseKind}`) }));
vi.mock("@/lib/AuthProvider", () => ({
  useAuth: () => ({
    selectedSchoolId: state.selectedSchoolId,
    workspaceAccess: { state: "ready", branch: { schoolId: state.schoolId, name: "School", slug: "school", status: "active" } },
  }),
}));
vi.mock("convex/react", () => ({ useQuery: (name: string, args: unknown) => {
  state.calls.push({ name, args });
  if (args === "skip") return undefined;
  if (name.endsWith("getStaffPeriodReportMode")) return { classId: "class", mode: state.mode };
  if (name.endsWith("getStudentReportCard")) return { classId: "class", className: "Nursery", sessionName: "2025", termName: "First", student: { _id: "student", name: "Ada" }, summary: { pendingSubjects: 0 },
    ...(state.releaseKind === "midterm_ca" ? { excludesFinalExam: true, releaseKind: "midterm_ca", reportTitle: "CA progress", includedCaSlots: ["ca1"], midtermGradingMode: "raw_ca_only", results: [{ subjectId: "math", subjectName: "Math", ca1: 12, caEarned: 12, caMax: 20, isRecorded: true }] } : { results: [] }) };
  return [];
} }));
vi.mock("@school/shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardBatchNavigator: ({ extrasHref }: { extrasHref?: string }) => {
    state.extrasHref = extrasHref;
    return null;
  },
  ReportCardDigitalView: () => <p>Graded results</p>,
  ReportCardToolbar: () => null,
  ReportCardPrintBlockedNotice: () => null,
  buildReportCardExtrasHref: () => "/assessments/report-card-extras",
}));
vi.mock("@school/shared/components/ReportCardPdfPrintView", () => ({
  ReportCardPdfPrintView: () => null,
}));
afterEach(() => {
  cleanup();
  state.calls.length = 0;
  state.schoolId = "school-default";
  state.selectedSchoolId = null;
  state.extrasHref = undefined;
  state.releaseKind = "full_term";
});
it("opens the verified graded report from a teacher legacy link", () => {
  state.mode = "graded";
  render(<TeacherReportCardPage />);
  expect(screen.getByText("Graded results")).toBeTruthy();
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ classId: "class", schoolId: "school-default" });
  expect(state.extrasHref).toBe("/assessments/report-card-extras");
});
it("threads the selected non-default schoolId through report-card queries and keeps the scoped extras link", () => {
  state.mode = "graded";
  state.schoolId = "school-branch-b";
  state.selectedSchoolId = "school-branch-b";
  render(<TeacherReportCardPage />);
  expect(screen.getByText("Graded results")).toBeTruthy();
  expect(state.calls.find(call => call.name.endsWith("getStaffPeriodReportMode"))?.args).toMatchObject({ schoolId: "school-branch-b" });
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ classId: "class", schoolId: "school-branch-b" });
  expect(state.calls.find(call => call.name.endsWith("getStudentsForReportCardBatch"))?.args).toMatchObject({ classId: "class", schoolId: "school-branch-b" });
  expect(state.extrasHref).toBe("/assessments/report-card-extras");
});
it("opens a midterm report in its own lane without exam or grade columns in raw mode", () => {
  state.mode = "graded";
  state.releaseKind = "midterm_ca";
  render(<TeacherReportCardPage />);
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ releaseKind: "midterm_ca" });
  expect(screen.getByText("CA progress")).toBeTruthy();
  expect(screen.getByText("12.00 / 20.00")).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: /exam|grade/i })).toBeNull();
});
it("keeps a narrative legacy link away from graded printing", () => {
  state.mode = "narrative";
  render(<TeacherReportCardPage />);
  expect(screen.getByText(/This class uses subject comments/)).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
});
