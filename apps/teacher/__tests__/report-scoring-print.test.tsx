import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReportCardSheetData } from "@school/shared";
import ReportPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({
  midterm: false, batch: false, stale: false, incomplete: false, student: "student1", classId: "class1",
  nativePrint: vi.fn(), open: vi.fn(), replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/assessments/report-cards",
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  useSearchParams: () => new URLSearchParams(`studentId=${state.student}&sessionId=session1&termId=term1&classId=${state.classId}${state.batch ? "&printClass=1" : ""}${state.midterm ? "&releaseKind=midterm_ca" : ""}`),
}));
vi.mock("@/lib/AuthProvider", () => ({
  useAuth: () => ({
    selectedSchoolId: null,
    workspaceAccess: { state: "ready", branch: { schoolId: "school1", name: "School 1", slug: "school-1", status: "active" } },
  }),
}));
vi.mock("convex/react", () => ({
  useQuery: (name: string) => {
    if (name.endsWith(":getClassMode")) return "graded";
    if (name.endsWith(":getStaffPeriodReportMode")) return { classId: state.classId, mode: "graded" };
    const report: ReportCardSheetData = {
      student: {
        _id: state.student, name: "Student 1", displayName: "Student 1", admissionNumber: "S/001",
        firstName: null, lastName: null, gender: null, dateOfBirth: null, guardianName: null,
        guardianPhone: null, address: null, houseName: null, nextTermBegins: null, photoUrl: null,
      },
      schoolName: "Example School", classId: state.classId, className: "Class 1", sessionName: "Session 1", termName: "Term 1",
      generatedAt: 0, assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
      summary: { totalSubjects: 1, recordedSubjects: 1, pendingSubjects: 0, averageScore: 80, totalScore: 80 },
      resultCalculationMode: state.incomplete ? "cumulative_annual" : "standalone",
      results: state.incomplete ? [{
        subjectId: "math", subjectName: "Mathematics", subjectCode: "MATH", ca1: 20, ca2: 20, ca3: 20,
        examScore: 20, total: 80, gradeLetter: "-", remark: "", isRecorded: true,
        calculationMode: "cumulative_annual", isCumulativeComplete: false, missingHistoricalTerms: ["first"],
      }] : [],
      ...(state.midterm ? { excludesFinalExam: true, reportAuthorityTitle: "Director", headTeacherComment: "Well done." } : {}),
      scoringPolicyWarning: state.stale ? "Issued report predates the completed regrade." : undefined,
    };
    if (name.endsWith(":getStudentReportCard")) return report;
    if (name.endsWith(":getClassReportCards")) return [report, {
      ...report,
      student: { ...report.student, _id: "other", name: "Student 2", admissionNumber: "S/002" },
      results: [],
      resultCalculationMode: "standalone",
      scoringPolicyWarning: undefined,
    }];
    return [];
  },
}));

vi.mock("@school/shared", async importOriginal => {
  const original = await importOriginal<typeof import("@school/shared")>();
  return { ...original, ReportCardBatchNavigator: () => null, ReportCardDigitalView: () => <p>Digital results</p> };
});
beforeEach(() => {
  Object.assign(state, { midterm: false, batch: false, stale: false, incomplete: false, student: "student1", classId: "class1" });
  vi.clearAllMocks();
  vi.stubGlobal("print", state.nativePrint);
  vi.stubGlobal("open", state.open);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:report-card"; }
    static revokeObjectURL() {}
  });
  Object.defineProperty(navigator, "pdfViewerEnabled", { value: false, configurable: true });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "pdfViewerEnabled");
  vi.unstubAllGlobals();
});

it("keeps the authority title in the midterm preview and print sheet", () => {
  state.midterm = true;
  render(<ReportPage />);
  expect(screen.getByText("Director:")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
  expect(screen.getByText("Director:")).toBeInTheDocument();
});

it("opens the single PDF view and checks the scoring warning before print", async () => {
  state.stale = true;
  render(<ReportPage />);
  fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
  await screen.findByText("1 page", undefined, { timeout: 5000 });
  expect(screen.getByLabelText("Layout")).toHaveValue("auto");
  expect(state.nativePrint).not.toHaveBeenCalled();
  expect(state.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Issued report predates the completed regrade.");
  expect(state.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Print issued copy anyway" }));
  expect(state.open).toHaveBeenCalledWith("blob:report-card", "_blank");
});

it("opens a batch without auto-print, counts duplex blanks and checks the warning on request", async () => {
  state.batch = true;
  state.stale = true;
  render(<ReportPage />);
  await screen.findByText("2 pages (2 students)", undefined, { timeout: 5000 });
  expect(state.nativePrint).not.toHaveBeenCalled();
  expect(state.open).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /new sheet/ }));
  await screen.findByText("3 pages (2 students · includes 1 duplex blank back)");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel print" }));
  expect(screen.getByText("3 pages (2 students · includes 1 duplex blank back)")).toBeInTheDocument();
  expect(state.open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(state.replace).toHaveBeenCalledWith(expect.not.stringContaining("printClass"));
});

it("does not carry a batch warning or layout selection into another class", async () => {
  state.batch = true;
  state.stale = true;
  const view = render(<ReportPage />);
  await screen.findByText("2 pages (2 students)", undefined, { timeout: 5000 });
  fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "compact" } });
  await screen.findByText("2 pages (2 students)");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  state.classId = "class2";
  view.rerender(<ReportPage />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Layout")).toHaveValue("auto");
  expect(state.open).not.toHaveBeenCalled();
});

it("drops a pending single print when the student changes", async () => {
  state.stale = true;
  const view = render(<ReportPage />);
  fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
  await screen.findByText("1 page", undefined, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  state.student = "student2";
  view.rerender(<ReportPage />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(state.open).not.toHaveBeenCalled();
});

it("blocks incomplete single printing but lets the rest of the class print", async () => {
  state.incomplete = true;
  state.stale = true;
  const view = render(<ReportPage />);
  expect(screen.getByText("Digital results")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Print blocked" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Print View" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();

  state.batch = true;
  view.rerender(<ReportPage />);
  expect(screen.getByText("Missing prior-term scores in Mathematics")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /Student 1/ })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: /Student 2/ })).toBeChecked();
  await screen.findByText("1 page (1 student)");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("checkbox", { name: /Student 1/ }));
  await screen.findByText("2 pages (2 students)");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Issued report predates the completed regrade.");
});

it("removes PDF actions if results become incomplete during the warning", async () => {
  state.stale = true;
  const view = render(<ReportPage />);
  fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
  await screen.findByText("1 page", undefined, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  state.incomplete = true;
  view.rerender(<ReportPage />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
  expect(state.open).not.toHaveBeenCalled();
});
