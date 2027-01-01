// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReportCardSheetData } from "@school/shared";
import { PortalReportCardLayout } from "./PortalWorkspaceContent";
import type { PortalWorkspaceData } from "@/portal-types";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@school/shared", async importOriginal => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardDigitalView: () => <div>Issued results</div>,
}));

const recordView = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const lanes = vi.hoisted(() => ({ fullTerm: null as ReportCardSheetData | null, midtermCa: null as ReportCardSheetData | null }));
vi.mock("convex/react", () => ({ useMutation: () => recordView, useQuery: () => lanes,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }) }));
const print = vi.fn();
const createUrl = vi.fn(() => "blob:issued-report");
beforeEach(() => {
  vi.clearAllMocks();
  lanes.midtermCa = null;
  vi.stubGlobal("print", print);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createUrl;
    static revokeObjectURL() {}
  });
  Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "pdfViewerEnabled");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const workspace = (warning?: string, { studentId = "student1", sessionId = "session1", termId = "term1" } = {}) => {
  const report: ReportCardSheetData = {
    schoolName: "Example School", classId: "class1", className: "Class 1", sessionName: sessionId, termName: termId,
    student: {
      _id: studentId, name: "Ada", displayName: "Ada", admissionNumber: "A/01",
      firstName: "Ada", lastName: null, gender: null, dateOfBirth: null, guardianName: null,
      guardianPhone: null, address: null, houseName: null, nextTermBegins: null, photoUrl: null,
    },
    generatedAt: 0, assessmentConfig: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examMax: 40 },
    summary: { totalSubjects: 0, recordedSubjects: 0, pendingSubjects: 0, averageScore: null, totalScore: 0 },
    scoringPolicyWarning: warning, results: [],
  };
  return {
    school: { id: "school1" }, selectedReportCard: report, selectedReportMode: "graded", selectedResultState: "released",
    selectedSessionId: sessionId, selectedTermId: termId,
    students: [], history: [], selectedStudentId: studentId,
  } as unknown as PortalWorkspaceData;
};

function layout(data: PortalWorkspaceData) {
  lanes.fullTerm = data.selectedResultState === "released" ? data.selectedReportCard : null;
  return <PortalReportCardLayout workspace={data} onSelectHistoryItem={() => {}} onSelectStudent={() => {}} />;
}

describe("family report printing", () => {
  it("shows both released lanes for one term and prints CA without an exam column", () => {
    const data = workspace();
    const fullTerm = data.selectedReportCard;
    if (!fullTerm) throw new Error("Missing test fixture");
    lanes.midtermCa = { ...fullTerm, reportAuthorityTitle: "Principal", releaseKind: "midterm_ca", excludesFinalExam: true, includedCaSlots: ["ca1"], midtermGradingMode: "scaled_100", reportTitle: "October progress", reportSubtitle: "First half of term", results: [
      { subjectId: "math", subjectName: "Mathematics", subjectCode: "MAT", ca1: 15, ca2: null, ca3: null, examScore: null, caEarned: 15, caMax: 20, scaledPercentage: 75, total: 75, gradeLetter: "A", remark: "", isRecorded: true },
    ] };
    render(layout(data));
    expect(screen.getByText("Issued results")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Midterm / CA Progress Report" }));
    expect(screen.getByRole("heading", { name: "October progress" })).toBeTruthy();
    expect(screen.getByText("Excludes final exam")).toBeTruthy();
    expect(screen.getByText("Principal:")).toBeTruthy();
    expect(screen.getByText(/15(?:\.00)? \/ 20/)).toBeTruthy();
    expect(screen.getByText(/75(?:\.00)?%/)).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: /exam/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Print midterm report" }));
    expect(print).toHaveBeenCalledOnce();
    expect(recordView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Full-Term Report Card" }));
    expect(screen.getByText("Issued results")).toBeTruthy();
  });
  it("warns before opening Print View and before exporting an outdated issued copy", async () => {
    render(layout(workspace("Issued copy predates the regrade.")));
    expect(screen.getByRole("status").className).toContain("rc-no-print");
    fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Issued results")).toBeTruthy();
    expect(createUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Export / Print" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Open Print View" }));
    await screen.findByText("1 page", {}, { timeout: 10_000 });
    expect(print).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Layout")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(createUrl).not.toHaveBeenCalled();
    expect(recordView).not.toHaveBeenCalled();
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("report-card-A-01.pdf");
      expect(this.href).toBe("blob:issued-report");
    });
    fireEvent.click(screen.getByRole("button", { name: "Download issued copy anyway" }));
    expect(download).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    expect(recordView).toHaveBeenCalledWith({ schoolId: "school1", studentId: "student1", sessionId: "session1", termId: "term1", reportKind: "graded", trigger: "print" });
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByTitle("Report card PDF for printing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel print" }));
    expect(screen.queryByTitle("Report card PDF for printing")).toBeNull();
    expect(recordView).toHaveBeenCalledOnce();
  });

  it("prints an issued narrative report even when receipt delivery fails", () => {
    recordView.mockRejectedValueOnce(new Error("Offline"));
    const data: PortalWorkspaceData = {
      ...workspace(), selectedReportMode: "narrative", selectedReportCard: null,
      selectedNarrativeReport: { issuedAt: 1, snapshot: { schoolName: "Example", studentName: "Ada", admissionNumber: "A/01", className: "Class 1", sessionName: "session1", termName: "term1", subjects: [] } },
    };
    render(layout(data));
    fireEvent.click(screen.getByRole("button", { name: "Print issued report" }));
    expect(print).toHaveBeenCalledOnce();
    expect(recordView).toHaveBeenCalledWith(expect.objectContaining({ reportKind: "narrative", trigger: "print" }));
  });

  it.each(["Export / Print", "Print View"])("opens the PDF with %s and prints only on request", async (button) => {
    render(layout(workspace()));
    fireEvent.click(screen.getByRole("button", { name: button }));
    await screen.findByText("1 page", {}, { timeout: 10_000 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(createUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    const frame = screen.getByTitle<HTMLIFrameElement>("Report card PDF for printing");
    expect(frame.src).toBe("blob:issued-report");
    const viewer = frame.contentWindow;
    if (!viewer) throw new Error("PDF frame was not mounted");
    const framePrint = vi.spyOn(viewer, "print").mockImplementation(() => {});
    vi.spyOn(viewer, "focus").mockImplementation(() => {});
    fireEvent.load(frame);
    expect(framePrint).toHaveBeenCalledOnce();
    expect(print).not.toHaveBeenCalled();
  });

  it("switches back to digital results without opening the print dialog", async () => {
    render(layout(workspace()));
    expect(screen.getByRole("button", { name: "Results", pressed: true })).toBeTruthy();
    expect(screen.getByText("Issued results")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Print View" }));
    expect(screen.getByRole("button", { name: "Print View", pressed: true })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Report card PDF" }, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Results" }));
    expect(screen.getByText("Issued results")).toBeTruthy();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it.each(["studentId", "sessionId", "termId"])("resets to Results after %s changes", (key) => {
    const { rerender } = render(layout(workspace()));
    fireEvent.click(screen.getByRole("button", { name: "Print View" }));
    rerender(layout(workspace(undefined, { [key]: "replacement" })));
    expect(screen.getByRole("button", { name: "Results", pressed: true })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Report card PDF" })).toBeNull();
  });
});
