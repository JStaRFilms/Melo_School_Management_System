import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReportCardSheetData } from "@school/shared";
import ReportPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({
  batch: false,
  preview: false,
  cumulative: false,
  stale: false,
  student: "student1",
  classId: "class1",
  print: vi.fn(),
  open: vi.fn(),
  replace: vi.fn(),
}));
const roster = [
  { studentId: "student1", studentName: "Ada Cole", admissionNumber: "001" },
  { studentId: "student2", studentName: "Bola Eze", admissionNumber: "002" },
];
vi.mock("next/navigation", () => ({
  usePathname: () => "/assessments/report-cards",
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  useSearchParams: () =>
    new URLSearchParams(
      `studentId=${state.student}&sessionId=session1&termId=term1&classId=${state.classId}${state.batch ? "&printClass=1" : ""}${state.preview ? "&view=print" : ""}`,
    ),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: "school1" },
      effectiveCapabilities: ["academic.report_cards.preview"],
    },
  }),
}));
vi.mock("convex/react", () => ({
  useQuery: (name: string) => {
    if (typeof name !== "string") return false;
    if (name.endsWith(":getClassMode")) return "graded";
    if (name.endsWith(":getStaffPeriodReportMode")) return { classId: state.classId, mode: "graded" };
    if (name.endsWith(":getStudentsForReportCardBatch")) return roster;
    const student = roster.find((row) => row.studentId === state.student);
    const incomplete = state.cumulative
      ? {
          calculationMode: "cumulative_annual" as const,
          firstTermTotal: 72,
          secondTermTotal: null,
          currentTermTotal: 81,
          isCumulativeComplete: false,
          missingHistoricalTerms: ["second" as const],
        }
      : {};
    const report: ReportCardSheetData = {
      student: {
        _id: state.student,
        name: student?.studentName ?? "Ada Cole",
        displayName: student?.studentName ?? "Ada Cole",
        admissionNumber: student?.admissionNumber ?? "001",
        firstName: null,
        lastName: null,
        gender: null,
        dateOfBirth: null,
        guardianName: null,
        guardianPhone: null,
        address: null,
        houseName: null,
        nextTermBegins: null,
        photoUrl: null,
      },
      schoolName: "Example School",
      classId: state.classId,
      className: "Class 1",
      sessionName: "Session 1",
      termName: "Term 1",
      generatedAt: 0,
      assessmentConfig: { ca1Max: 15, ca2Max: 25, ca3Max: 0, examMax: 60 },
      summary: { totalSubjects: 15, recordedSubjects: 15, pendingSubjects: 0, averageScore: 81, totalScore: 1215 },
      classTeacherComment: state.student === "student1" ? "Ada's comment" : "Bola's comment",
      resultCalculationMode: state.cumulative ? "cumulative_annual" : "standalone",
      results: Array.from({ length: 15 }, (_, i) => ({
        subjectId: `s${i + 1}`,
        subjectName: `Subject ${i + 1}`,
        subjectCode: `SUB${i + 1}`,
        ca1: 10,
        ca2: 21,
        ca3: null,
        examScore: 50,
        total: 81,
        isRecorded: true,
        gradeLetter: "B",
        remark: "Good",
        ...incomplete,
      })),
      scoringPolicyWarning: state.stale ? "Issued report predates the completed regrade." : undefined,
    };
    if (name.endsWith(":getStudentReportCard")) return report;
    if (name.endsWith(":getClassReportCards")) {
      return [
        report,
        {
          ...report,
          student: { ...report.student, _id: "student2", name: "Bola Eze", displayName: "Bola Eze", admissionNumber: "002" },
          results: [],
          resultCalculationMode: "standalone",
          scoringPolicyWarning: undefined,
        },
      ];
    }
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock("../app/assessments/report-cards/components/ReportCardAdminPanel", () => ({ ReportCardAdminPanel: () => null }));
vi.mock("../../../packages/shared/src/report-card-pdf/engine", () => ({
  renderReportCardPdf: async (cards: ReportCardSheetData[], options?: { duplex?: boolean }) => {
    const contentPages = cards.length;
    const blankPages = options?.duplex && cards.length > 1 ? cards.length - 1 : 0;
    return {
      bytes: new TextEncoder().encode(cards.map((card) => card.student.name).join(",")),
      totalPages: contentPages + blankPages,
      contentPages,
      blankPages,
      studentSummaries: cards.map((card) => ({ studentId: card.student._id, pageCount: 1 })),
    };
  },
}));
vi.mock("../../../packages/shared/src/components/ReportCardPdfCanvasPreview", () => ({
  A4_CSS_WIDTH: 794,
  ReportCardPdfCanvasPreview: ({ bytes }: { bytes: Uint8Array }) => (
    <p>Print sheet for {new TextDecoder().decode(bytes)}</p>
  ),
}));
beforeAll(async () => {
  await import("@school/shared/components/ReportCardPdfPrintView");
});

beforeEach(() => {
  Object.assign(state, {
    batch: false,
    preview: false,
    cumulative: false,
    stale: false,
    student: "student1",
    classId: "class1",
  });
  state.print = vi.fn();
  state.open = vi.fn();
  state.replace = vi.fn();
  window.print = state.print;
  vi.stubGlobal("open", state.open);
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => "blob:report"),
      revokeObjectURL: vi.fn(),
    }),
  );
  Object.defineProperty(navigator, "pdfViewerEnabled", { value: false, configurable: true });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "pdfViewerEnabled");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("blocks single-print until the stale issued copy is acknowledged", async () => {
  state.stale = true;
  state.preview = true;
  render(<ReportPage />);
  await screen.findByText("Print sheet for Ada Cole", undefined, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Print issued copy anyway" }));
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
});

it("opens a batch without auto-print, counts duplex blanks and checks the warning on request", async () => {
  state.batch = true;
  state.stale = true;
  render(<ReportPage />);
  await screen.findByText("2 pages (2 students)", undefined, { timeout: 5000 });
  expect(state.print).not.toHaveBeenCalled();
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
  await screen.findByText("2 pages (2 students)", undefined, { timeout: 5000 });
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
  state.preview = true;
  const view = render(<ReportPage />);
  await screen.findByText("Print sheet for Ada Cole", undefined, { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  state.student = "student2";
  view.rerender(<ReportPage />);
  await screen.findByText("Print sheet for Bola Eze");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("keeps learner order and the CA breakdown across review and printable preview", async () => {
  const view = render(<ReportPage />);
  expect(screen.getByRole("heading", { name: "Ada Cole" })).toBeVisible();
  expect(screen.getByText("Ada's comment")).toBeVisible();
  expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Show CA breakdown" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.replace).toHaveBeenLastCalledWith(
    "/assessments/report-cards?studentId=student2&sessionId=session1&termId=term1&classId=class1",
    { scroll: false },
  );
  state.student = "student2";
  view.rerender(<ReportPage />);
  expect(screen.getByText("Bola's comment")).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "CA1 / 15" })).toBeVisible();
  expect(screen.queryByText("Ada's comment")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Printable preview" }));
  expect(state.replace).toHaveBeenLastCalledWith(expect.stringContaining("view=print"), { scroll: false });
  state.preview = true;
  view.rerender(<ReportPage />);
  expect(await screen.findByText("Print sheet for Bola Eze")).toBeVisible();
  expect(screen.getByRole("button", { name: "Back to review" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(state.replace).toHaveBeenLastCalledWith(
    "/assessments/report-cards?studentId=student1&sessionId=session1&termId=term1&classId=class1&view=print",
    { scroll: false },
  );
  state.student = "student1";
  view.rerender(<ReportPage />);
  expect(await screen.findByText("Print sheet for Ada Cole")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Back to review" }));
  expect(state.replace).toHaveBeenLastCalledWith(
    "/assessments/report-cards?studentId=student1&sessionId=session1&termId=term1&classId=class1",
    { scroll: false },
  );
  state.preview = false;
  view.rerender(<ReportPage />);
  expect(screen.getByRole("heading", { name: "Ada Cole" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Printable preview" })).toHaveFocus();
  expect(screen.getByRole("columnheader", { name: "CA1 / 15" })).toBeVisible();
  expect(state.print).not.toHaveBeenCalled();
});

it("shows every subject, expands only configured CA columns, and keeps read-only controls read-only", () => {
  render(<ReportPage />);
  const table = within(screen.getByRole("table"));
  expect(table.getAllByRole("rowheader")).toHaveLength(15);
  expect(table.getByRole("columnheader", { name: "CA / 40" })).toBeVisible();
  expect(within(table.getAllByRole("row")[1]).getByRole("cell", { name: "31 / 40" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Show CA breakdown" }));
  expect(table.getByRole("columnheader", { name: "CA1 / 15" })).toBeVisible();
  expect(table.getByRole("columnheader", { name: "CA2 / 25" })).toBeVisible();
  expect(table.queryByRole("columnheader", { name: /CA3/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Certify this report card")).not.toBeInTheDocument();
  expect(screen.queryByText("Edit comments")).not.toBeInTheDocument();
});

it("keeps annual totals separate from the CA display and blocks incomplete cumulative printing", async () => {
  state.cumulative = true;
  const view = render(<ReportPage />);
  expect(screen.getByRole("columnheader", { name: /Annual average/ })).toBeVisible();
  expect(screen.getAllByText("Pending prior-term scores")).toHaveLength(15);
  state.preview = true;
  view.rerender(<ReportPage />);
  expect(screen.getByText(/Printing is blocked/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Print" })).not.toBeInTheDocument();
  expect(state.print).not.toHaveBeenCalled();

  state.batch = true;
  view.rerender(<ReportPage />);
  expect(screen.getByRole("checkbox", { name: /Ada Cole/ })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: /Bola Eze/ })).toBeChecked();
  await screen.findByText("1 page (1 student)");
});
