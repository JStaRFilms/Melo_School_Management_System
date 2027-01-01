import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CertifyReportCard } from "../app/assessments/report-cards/components/CertifyReportCard";
import ReportCardPage from "../app/assessments/report-cards/page";
import type { Id } from "../../../packages/convex/_generated/dataModel";
import type { ReportCardSheetData } from "@school/shared";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(), branch: "branch-b", query: vi.fn(), certify: vi.fn(), replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => "/assessments/report-cards",
  useSearchParams: () => mocks.params,
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({ workspaceAccess: mocks.branch
    ? { state: "ready", branch: { schoolId: mocks.branch }, effectiveCapabilities: ["academic.assessments.enter", "academic.report_cards.publish_final"] }
    : { state: "loading" } }),
}));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => mocks.certify }));
vi.mock("@school/shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardBatchNavigator: () => null,
  buildReportCardExtrasHref: () => "/assessments/report-card-extras?studentId=student-b",
}));
vi.mock("@school/shared/components/ReportCardPdfPrintView", () => ({
  ReportCardPdfPrintView: () => <p>Batch PDF</p>,
}));
vi.mock("../app/assessments/report-cards/components/ReportCardLauncher", () => ({
  ReportCardLauncher: () => <p>Launcher</p>,
}));
vi.mock("../app/assessments/report-cards/components/ReportCardAdminPanel", () => ({
  ReportCardAdminPanel: () => null,
}));
vi.mock("@school/shared/exam-recording", () => ({ reportCardReviewKey: () => "review-key" }));

const sheet = {
  student: { _id: "student-b", admissionNumber: "B-100", name: "Student B" },
  classId: "class-b", className: "Class B", sessionName: "2026", termName: "First",
  summary: { pendingSubjects: 0 }, gradingPolicy: { source: "current", version: 1, bands: [{ gradeLetter: "A", minScore: 0, maxScore: 100, remark: "Pass" }] }, results: [],
} as unknown as ReportCardSheetData;
const selectedSchool = "branch-b" as Id<"schools">;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.branch = "branch-b";
  mocks.params = new URLSearchParams("schoolId=branch-b&studentId=student-b&classId=class-b&sessionId=session-b&termId=term-b");
  mocks.query.mockImplementation((ref, args) => args === "skip" ? undefined :
    typeof ref !== "string" ? false : ref.endsWith("getClassMode") ? "graded" :
    ref.endsWith("getClassReportCards") || ref.endsWith("getStudentsForReportCardBatch") ? [] : sheet);
});

describe("report card branch handoff", () => {
  it("passes the selected school to preview, roster and class-print queries", async () => {
    const view = render(<ReportCardPage />);
    await waitFor(() => expect(mocks.query).toHaveBeenCalledWith(
      "functions/academic/reportCards:getStudentReportCard", expect.objectContaining({ schoolId: selectedSchool, studentId: "student-b" }),
    ));
    expect(mocks.query).toHaveBeenCalledWith("functions/academic/reportCards:getStudentsForReportCardBatch",
      expect.objectContaining({ schoolId: selectedSchool, classId: "class-b" }));
    mocks.query.mockClear();
    mocks.params.set("printClass", "1");
    view.rerender(<ReportCardPage />);
    expect(mocks.query).toHaveBeenCalledWith("functions/academic/reportCards:getClassReportCards",
      expect.objectContaining({ schoolId: selectedSchool, classId: "class-b" }));
    expect(mocks.query).toHaveBeenCalledWith("functions/academic/reportCards:getStudentReportCard", "skip");
  });

  it("includes the branch in the report-card extras link", () => {
    render(<ReportCardPage />);
    fireEvent.click(screen.getByText("Report settings"));
    expect(screen.getByRole("link", { name: "Edit report extras" })).toHaveAttribute("href", "/assessments/report-card-extras?studentId=student-b&schoolId=branch-b");
  });

  it("does not request or display a tuple from a link to another branch", () => {
    mocks.params.set("schoolId", "branch-a");
    mocks.params.set("printClass", "1");
    render(<ReportCardPage />);
    expect(screen.getByRole("link", { name: "Choose a new selection" })).toBeInTheDocument();
    expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/reportCards:getStudentReportCard", expect.any(Object));
    expect(screen.queryByText("Student B")).not.toBeInTheDocument();
    expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/reportCards:getClassReportCards", expect.any(Object));
    expect(screen.queryByText("Batch PDF")).not.toBeInTheDocument();
  });

  it("prompts before replacing an explicitly linked tuple on a branch change", () => {
    const { rerender } = render(<ReportCardPage />);
    mocks.query.mockClear();
    mocks.branch = "";
    rerender(<ReportCardPage />);
    expect(screen.getByText("Loading report card workspace...")).toBeInTheDocument();
    expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/reportCards:getStudentReportCard", expect.any(Object));
    mocks.branch = "branch-a";
    rerender(<ReportCardPage />);
    expect(screen.getByRole("link", { name: "Choose a new selection" })).toHaveAttribute("href", "/assessments/report-cards");
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalledWith("functions/academic/reportCards:getStudentReportCard", expect.any(Object));
  });

  it("certifies the preview's selected branch, not a new or default branch", async () => {
    mocks.query.mockReturnValue(true);
    mocks.certify.mockResolvedValue(123);
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    render(<CertifyReportCard schoolId={selectedSchool} reportCard={sheet} sessionId="session-b" termId="term-b" />);
    fireEvent.click(screen.getByRole("button", { name: "Certify this report card" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "B-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm certification" }));
    await waitFor(() => expect(mocks.certify).toHaveBeenCalledWith(expect.objectContaining({
      schoolId: selectedSchool, studentId: "student-b", classId: "class-b", reviewedKey: "review-key",
    })));
  });
});
