import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import ReportPage from "../app/assessments/report-cards/page";

const state = vi.hoisted(() => ({ batch: false, preview: false, cumulative: false, stale: false, student: "student1", classId: "class1", print: vi.fn(), replace: vi.fn() }));
const roster = [
  { studentId: "student1", studentName: "Ada Cole", admissionNumber: "001" },
  { studentId: "student2", studentName: "Bola Eze", admissionNumber: "002" },
];
vi.mock("next/navigation", () => ({
  usePathname: () => "/assessments/report-cards",
  useRouter: () => ({ push: vi.fn(), replace: state.replace }),
  useSearchParams: () => new URLSearchParams(`studentId=${state.student}&sessionId=session1&termId=term1&classId=${state.classId}${state.batch ? "&printClass=1" : ""}${state.preview ? "&view=print" : ""}`),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school1" },
    effectiveCapabilities: ["academic.report_cards.preview"] } }),
}));
vi.mock("convex/react", () => ({
  useQuery: (name: string) => {
    if (typeof name !== "string") return false;
    if (name.endsWith(":getClassMode")) return "graded";
    if (name.endsWith(":getStaffPeriodReportMode")) return { classId: state.classId, mode: "graded" };
    if (name.endsWith(":getStudentsForReportCardBatch")) return roster;
    const student = roster.find(row => row.studentId === state.student);
    const incomplete = state.cumulative ? { calculationMode: "cumulative_annual", firstTermTotal: 72, secondTermTotal: null, currentTermTotal: 81, isCumulativeComplete: false } : {};
    const report = { student: { _id: state.student, name: student?.studentName, admissionNumber: student?.admissionNumber },
      classId: state.classId, className: "Class 1", sessionName: "Session 1", termName: "Term 1",
      assessmentConfig: { ca1Max: 15, ca2Max: 25, ca3Max: 0, examMax: 60 },
      classTeacherComment: state.student === "student1" ? "Ada's comment" : "Bola's comment",
      resultCalculationMode: state.cumulative ? "cumulative_annual" : "standalone",
      results: Array.from({ length: 15 }, (_, i) => ({ subjectId: `s${i + 1}`, subjectName: `Subject ${i + 1}`, ca1: 10, ca2: 21, ca3: null,
        examScore: 50, total: 81, isRecorded: true, gradeLetter: "B", remark: "Good", ...incomplete })),
      scoringPolicyWarning: state.stale ? "Issued report predates the completed regrade." : undefined };
    if (name.endsWith(":getStudentReportCard")) return report;
    if (name.endsWith(":getClassReportCards")) return [report];
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock("../app/assessments/report-cards/components/ReportCardAdminPanel", () => ({ ReportCardAdminPanel: () => null }));
vi.mock("@school/shared", async importOriginal => {
  const original = await importOriginal<typeof import("@school/shared")>();
  return { ...original,
    ReportCardBatchPrintStackV2: ({ onReady }: { onReady: () => void }) => <button onClick={onReady}>Batch ready</button> };
});
vi.mock("../../../packages/shared/src/report-card-pdf/engine", () => ({
  renderReportCardPdf: async ([card]: import("@school/shared").ReportCardSheetData[]) => ({
    bytes: new TextEncoder().encode(card.student.name), totalPages: 1, contentPages: 1, blankPages: 0, studentSummaries: [],
  }),
}));
vi.mock("../../../packages/shared/src/components/ReportCardPdfCanvasPreview", () => ({
  A4_CSS_WIDTH: 794,
  ReportCardPdfCanvasPreview: ({ bytes }: { bytes: Uint8Array }) => <p>Print sheet for {new TextDecoder().decode(bytes)}</p>,
}));
beforeEach(() => { state.batch = false; state.preview = false; state.cumulative = false; state.stale = false; state.student = "student1"; state.classId = "class1"; state.print = vi.fn(); state.replace = vi.fn(); window.print = state.print;
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:report"), revokeObjectURL: vi.fn() }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("blocks single-print until the stale issued copy is acknowledged", async () => {
  state.stale = true; state.preview = true;
  render(<ReportPage />);
  await screen.findByText("Print sheet for Ada Cole");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Print issued copy anyway" }));
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
});

it("shows the batch warning before the auto-print trigger", () => {
  state.batch = true; state.stale = true;
  render(<ReportPage />);
  fireEvent.click(screen.getByRole("button", { name: "Batch ready" }));
  expect(state.print).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("does not print a new class with a previously acknowledged batch warning", () => {
  vi.useFakeTimers();
  state.batch = true; state.stale = true;
  const view = render(<ReportPage />);
  fireEvent.click(screen.getByRole("button", { name: "Batch ready" }));
  fireEvent.click(screen.getByRole("button", { name: "Print issued copy anyway" }));
  state.classId = "class2";
  view.rerender(<ReportPage />);
  act(() => vi.runAllTimers());
  expect(state.print).not.toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Batch ready" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Print issued copy anyway" }));
  act(() => vi.advanceTimersByTime(250));
  expect(state.print).toHaveBeenCalledOnce();
  act(() => window.dispatchEvent(new Event("afterprint")));
  expect(state.replace).toHaveBeenCalledOnce();
  view.unmount();
});

it("drops a pending single print when the student changes", async () => {
  state.stale = true; state.preview = true;
  const view = render(<ReportPage />);
  await screen.findByText("Print sheet for Ada Cole");
  fireEvent.click(screen.getByRole("button", { name: "Print" }));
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
  expect(state.replace).toHaveBeenLastCalledWith("/assessments/report-cards?studentId=student2&sessionId=session1&termId=term1&classId=class1", { scroll: false });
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
  expect(state.replace).toHaveBeenLastCalledWith("/assessments/report-cards?studentId=student1&sessionId=session1&termId=term1&classId=class1&view=print", { scroll: false });
  state.student = "student1";
  view.rerender(<ReportPage />);
  expect(await screen.findByText("Print sheet for Ada Cole")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Back to review" }));
  expect(state.replace).toHaveBeenLastCalledWith("/assessments/report-cards?studentId=student1&sessionId=session1&termId=term1&classId=class1", { scroll: false });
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

it("keeps annual totals separate from the CA display and blocks incomplete cumulative printing", () => {
  state.cumulative = true;
  const view = render(<ReportPage />);
  expect(screen.getByRole("columnheader", { name: /Annual average/ })).toBeVisible();
  expect(screen.getAllByText("Pending prior-term scores")).toHaveLength(15);
  state.preview = true;
  view.rerender(<ReportPage />);
  expect(screen.getByText(/Printing is blocked/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Print" })).not.toBeInTheDocument();
  expect(state.print).not.toHaveBeenCalled();
});
