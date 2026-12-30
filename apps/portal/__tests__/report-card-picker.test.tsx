// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type { PortalHistoryItem, PortalWorkspaceData } from "../lib/portal-types";
import { PortalWorkspaceContent } from "../app/(portal)/components/portal-workspace/PortalWorkspaceContent";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  params: new URLSearchParams(),
  data: undefined as PortalWorkspaceData | undefined,
}));
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn().mockResolvedValue(undefined),
  useAction: () => vi.fn(),
  useQuery: (reference: Parameters<typeof getFunctionName>[0]) => getFunctionName(reference).endsWith(":getReleasedTermReportCards")
    ? { midtermCa: null, fullTerm: mocks.data?.selectedResultState === "released" ? mocks.data.selectedReportCard : null }
    : mocks.data,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report-cards",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.params,
}));
vi.mock("@school/shared", async importOriginal => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardToolbar: () => <div>Print controls</div>,
  ReportCardDigitalView: ({ reportCard }: { reportCard: { classTeacherComment?: string } }) => <div>Issued results {reportCard.classTeacherComment}</div>,
}));

const student = (studentId: string, name: string) => ({
  studentId, userId: "user", name, admissionNumber: "001", classId: "class", className: "Primary 4",
  schoolId: "school", schoolName: "Example School", schoolLogoUrl: null, relationship: null, photoUrl: null,
  isActive: studentId === "naya", enrollmentState: "active" as const,
});
const graded: PortalHistoryItem = {
  sessionId: "s1", termId: "second", sessionName: "2026/27", termName: "Second Term", classId: "class", className: "Primary 4",
  mode: "graded", issued: true, generatedAt: 1, totalSubjects: 2, recordedSubjects: 2, pendingSubjects: 0,
  averageScore: 83, totalScore: 166, resultCalculationMode: "standalone", href: "/report-cards", note: null,
};
const unreleased: PortalHistoryItem = { ...graded, termId: "first", termName: "First Term", issued: false };
const reportCard = {
  student: { _id: "naya", name: "Naya Kuro" }, sessionName: "2026/27", termName: "Second Term", classId: "class",
  classTeacherComment: "Pending teacher comment", summary: { averageScore: 83, recordedSubjects: 2, pendingSubjects: 0 }, results: [],
} as unknown as PortalWorkspaceData["selectedReportCard"];

function workspace(overrides: Partial<PortalWorkspaceData> = {}): PortalWorkspaceData {
  return {
    school: { id: "school", name: "Example School", logoUrl: null, theme: { primaryColor: "#000", accentColor: "#fff" } },
    viewer: { userId: "user", name: "Kemi Sori", role: "parent", schoolId: "school" },
    students: [student("naya", "Naya Kuro"), student("dara", "Dara Okocha")],
    selectedStudentId: "naya", selectedStudent: student("naya", "Naya Kuro"),
    selectedSessionId: "s1", selectedTermId: "second", activeSession: null, activeTerm: null,
    selectedResultState: "released", selectedReportMode: "graded", selectedReportNeedsReview: false,
    selectedNarrativeReport: null, selectedReportCard: reportCard, history: [graded, unreleased], notifications: [],
    ...overrides,
  };
}
function show(params: string, data = workspace()) {
  mocks.params = new URLSearchParams(params);
  mocks.data = data;
  return render(<PortalWorkspaceContent mode="report-cards" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

describe("family report card picker", () => {
  it("asks for a child and term before showing any report", () => {
    show("studentId=naya");
    expect(screen.getByText("Choose a child and term to find their report.")).toBeInTheDocument();
    const choice = within(screen.getByRole("region", { name: "Child and term" }));
    expect(choice.getByRole("combobox", { name: "Child" })).toHaveValue("naya");
    expect(choice.getByRole("combobox", { name: "Term" })).toHaveValue("s1:second");
    expect(screen.queryByText(/Issued results/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change child or term" })).not.toBeInTheDocument();

    fireEvent.click(choice.getByRole("button", { name: "Show report" }));
    expect(mocks.replace).toHaveBeenCalledWith("/report-cards?studentId=naya&sessionId=s1&termId=second&resultKind=end_of_term");
  });

  it("loads the other child's terms when the child changes", () => {
    show("studentId=naya");
    fireEvent.change(screen.getByRole("combobox", { name: "Child" }), { target: { value: "dara" } });
    expect(mocks.replace).toHaveBeenCalledWith("/report-cards?studentId=dara");
  });

  it("labels an unreleased term as a check and does not open a report for it", () => {
    show("studentId=naya");
    fireEvent.change(screen.getByRole("combobox", { name: "Term" }), { target: { value: "s1:first" } });
    expect(screen.getByRole("option", { name: "First Term · 2026/27 · Not ready" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check report" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show report" })).not.toBeInTheDocument();
  });

  it("changes child or term in a dialog around the report, outside the print sheet", () => {
    show("studentId=naya&sessionId=s1&termId=second");
    expect(screen.getByText("Naya Kuro · Second Term · 2026/27")).toBeInTheDocument();
    expect(screen.getByText(/Issued results/)).toBeInTheDocument();
    const header = screen.getByRole("heading", { name: "Report cards", level: 1 }).closest("header");
    expect(header).toHaveClass("rc-no-print", "print:hidden");

    fireEvent.click(screen.getByRole("button", { name: "Change child or term" }));
    const dialog = screen.getByRole("dialog", { name: "Change child or term" });
    expect(dialog).toHaveClass("rc-no-print");
    expect(within(screen.getByRole("region", { name: "Report preview" })).queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(dialog).getByText("Only reports released by the school are shown.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Term" }), { target: { value: "s1:first" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check report" }));
    expect(mocks.replace).toHaveBeenCalledWith("/report-cards?studentId=naya&sessionId=s1&termId=first&resultKind=end_of_term");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a calm unavailable state without leaking unreleased scores or comments", () => {
    show("studentId=naya&sessionId=s1&termId=first", workspace({ selectedTermId: "first", selectedResultState: "withheld" }));
    expect(screen.getByRole("heading", { name: "Report not published" })).toBeInTheDocument();
    expect(screen.getByText("Results for this term have not been published.")).toBeInTheDocument();
    expect(screen.queryByText(/Issued results|Pending teacher comment|83/)).not.toBeInTheDocument();
    expect(screen.queryByText("Print controls")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change selection" }));
    expect(screen.getByRole("dialog", { name: "Change child or term" })).toBeInTheDocument();
  });

  it("keeps the narrative print sheet on white paper and hides it until issued", () => {
    const narrative = { ...graded, mode: "narrative" as const };
    const notReady = show("studentId=naya&sessionId=s1&termId=second",
      workspace({ selectedReportMode: "narrative", selectedReportCard: null, history: [{ ...narrative, issued: false }] }));
    expect(screen.getByRole("heading", { name: "Report not ready" })).toBeInTheDocument();
    expect(screen.queryByText("Print issued report")).not.toBeInTheDocument();
    notReady.unmount();

    show("studentId=naya&sessionId=s1&termId=second", workspace({ selectedReportMode: "narrative", selectedReportCard: null, history: [narrative],
      selectedNarrativeReport: { issuedAt: 1, snapshot: { schoolName: "Example School", studentName: "Naya Kuro", admissionNumber: "001",
        className: "Primary 4", sessionName: "2026/27", termName: "Second Term", subjects: [] } } }));
    expect(screen.getByText("Print issued report")).toBeInTheDocument();
    expect(document.querySelector(".narrative-paper")).toHaveClass("bg-white");
  });
});
