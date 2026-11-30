// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TeacherReportCardPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({
  mode: "graded" as "graded" | "narrative",
  schoolId: "school-default",
  selectedSchoolId: null as string | null,
  extrasHref: undefined as string | undefined,
  calls: [] as Array<{ name: string; args: unknown }>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/assessments/report-cards",
  useSearchParams: () => new URLSearchParams("studentId=student&sessionId=session&termId=term") }));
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
  if (name.endsWith("getStudentReportCard")) return { classId: "class", className: "Nursery", sessionName: "2025", termName: "First", student: { _id: "student", name: "Ada" }, summary: { pendingSubjects: 0 }, results: [] };
  return [];
} }));
vi.mock("@school/shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardBatchNavigator: ({ extrasHref }: { extrasHref?: string }) => {
    state.extrasHref = extrasHref;
    return null;
  },
  ReportCardPdfPrintView: () => null,
  ReportCardDigitalView: () => <p>Graded results</p>,
  ReportCardToolbar: () => null,
  ReportCardPrintBlockedNotice: () => null,
  buildReportCardExtrasHref: () => "/assessments/report-card-extras",
}));
afterEach(() => {
  cleanup();
  state.calls.length = 0;
  state.schoolId = "school-default";
  state.selectedSchoolId = null;
  state.extrasHref = undefined;
});
it("opens the verified graded report from a teacher legacy link", () => {
  state.mode = "graded";
  render(<TeacherReportCardPage />);
  expect(screen.getByText("Graded results")).toBeTruthy();
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ classId: "class", schoolId: "school-default" });
  expect(state.extrasHref).toBe("/assessments/report-card-extras");
});
it("threads the selected non-default schoolId through report-card queries and hides unscoped extras link", () => {
  state.mode = "graded";
  state.schoolId = "school-branch-b";
  state.selectedSchoolId = "school-branch-b";
  render(<TeacherReportCardPage />);
  expect(screen.getByText("Graded results")).toBeTruthy();
  expect(state.calls.find(call => call.name.endsWith("getStaffPeriodReportMode"))?.args).toMatchObject({ schoolId: "school-branch-b" });
  expect(state.calls.find(call => call.name.endsWith("getStudentReportCard"))?.args).toMatchObject({ classId: "class", schoolId: "school-branch-b" });
  expect(state.calls.find(call => call.name.endsWith("getStudentsForReportCardBatch"))?.args).toMatchObject({ classId: "class", schoolId: "school-branch-b" });
  expect(state.extrasHref).toBeUndefined();
});
it("keeps a narrative legacy link away from graded printing", () => {
  state.mode = "narrative";
  render(<TeacherReportCardPage />);
  expect(screen.getByText(/This class uses subject comments/)).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith("getStudentReportCard") && call.args !== "skip")).toBe(false);
});
