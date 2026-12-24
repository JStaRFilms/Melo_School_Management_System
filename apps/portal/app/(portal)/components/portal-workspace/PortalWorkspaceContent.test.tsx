// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type { PortalWorkspaceData } from "@/portal-types";

const state = vi.hoisted(() => ({ workspace: null as unknown }));
vi.mock("convex/react", () => ({ useMutation: () => vi.fn().mockResolvedValue(undefined), useQuery: (reference: Parameters<typeof getFunctionName>[0]) => {
  const data = state.workspace as PortalWorkspaceData;
  return getFunctionName(reference).endsWith(":getReleasedTermReportCards")
    ? { midtermCa: null, fullTerm: data.selectedResultState === "released" ? data.selectedReportCard : null } : data;
}, useAction: () => vi.fn(), usePaginatedQuery: (reference: Parameters<typeof getFunctionName>[0]) => ({ results: getFunctionName(reference).endsWith(":listResultSessions") ? [{ sessionId: "session", name: "2025" }] : (state.workspace as PortalWorkspaceData).history.filter(item => item.issued), status: "Exhausted", loadMore: vi.fn() }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report-cards", useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("studentId=child&sessionId=session&termId=term"),
}));
vi.mock("@school/shared", async importOriginal => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  ReportCardToolbar: () => <div>Graded toolbar</div>,
  ReportCardDigitalView: () => <div>Graded results</div>,
}));
import { PortalWorkspaceContent } from "./PortalWorkspaceContent";

afterEach(cleanup);
const base = {
  school: { id: "school", name: "School", logoUrl: null, theme: { primaryColor: "#0f172a", accentColor: "#2563eb" } },
  viewer: { userId: "parent", name: "Parent", role: "parent", schoolId: "school" },
  students: [], selectedStudentId: "child", selectedSessionId: "session", selectedTermId: "term",
  selectedStudent: null, activeSession: null, activeTerm: null,
  history: [{ mode: "narrative", issued: false, sessionId: "session", termId: "term", sessionName: "2025", termName: "Term 1",
    classId: "class", className: "Nursery", generatedAt: 1, href: "/report-cards", note: "Report not ready" }],
  notifications: [], selectedReportMode: "narrative", selectedReportCard: null, selectedNarrativeReport: null,
} as unknown as PortalWorkspaceData;

describe("portal report dispatch", () => {
  it("hides profile correction entry points from student portal users", () => {
    state.workspace = { ...base, viewer: { ...base.viewer, role: "student" } };
    render(<PortalWorkspaceContent mode="dashboard" />);
    expect(screen.queryByRole("button", { name: "Correct my details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Correct this child's profile" })).toBeNull();
  });
  it("shows neutral unissued results and report without print or numeric fallback", () => {
    state.workspace = base;
    const view = render(<PortalWorkspaceContent mode="report-cards" />);
    expect(screen.getByText("Report not ready")).toBeTruthy();
    expect(screen.queryByText(/Print issued report/)).toBeNull();
    expect(screen.queryByText("Graded results")).toBeNull();
    view.rerender(<PortalWorkspaceContent mode="results" />);
    expect(screen.getByText("No published reports for this session.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Term 1/ })).toBeNull();
    expect(screen.queryByText(/0 subjects/)).toBeNull();
    view.rerender(<PortalWorkspaceContent mode="dashboard" />);
    expect(screen.getByText(/The school has not published this term/)).toBeTruthy();
    expect(screen.queryByText(/scored an average/)).toBeNull();
  });
  it("shows an ambiguous unissued period on dashboard, history, and report without a class or draft fallback", () => {
    state.workspace = { ...base, selectedReportMode: null, selectedReportNeedsReview: true,
      selectedReportCard: null, selectedNarrativeReport: null,
      history: [{ mode: "needs_review", issued: false, sessionId: "session", termId: "term",
        sessionName: "2025", termName: "Term 1", generatedAt: 1,
        href: "/report-cards", note: "Historical report needs school review." }],
    };
    const view = render(<PortalWorkspaceContent mode="dashboard" />);
    expect(screen.getByRole("status").textContent).toBe("Historical report needs school review.");
    expect(screen.getByText(/Needs school review/)).toBeTruthy();
    expect(screen.queryByText(/scored an average|Nursery|Private narrative draft|Graded results/)).toBeNull();
    view.rerender(<PortalWorkspaceContent mode="results" />);
    expect(screen.getByRole("status").textContent).toBe("Historical report needs school review.");
    expect(screen.getByText("No published reports for this session.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Term 1/ })).toBeNull();
    expect(screen.queryByText(/Open report card|Open progress report|Graded results|Nursery/)).toBeNull();
    view.rerender(<PortalWorkspaceContent mode="report-cards" />);
    expect(screen.getByRole("status").textContent).toBe("Historical report needs school review.");
    expect(screen.queryByText(/Graded results|Print issued report|Nursery|Private narrative draft/)).toBeNull();
  });
  it("links an individual release notice to an issued older report while the selected term is withheld", () => {
    const href = "/report-cards?studentId=child&sessionId=session&termId=earlier";
    state.workspace = { ...base, selectedReportMode: "graded", selectedResultState: "withheld",
      history: [{ ...base.history[0], mode: "graded", termId: "earlier", issued: true, href,
        totalSubjects: 1, recordedSubjects: 1, pendingSubjects: 0, averageScore: 80, totalScore: 80, resultCalculationMode: "standalone" }],
      notifications: [
        { id: "report-available-1", title: "Report card is available", body: "Open the earlier report.", tone: "success", href },
        { id: "report-available-2", title: "Unmatched report", body: "Should stay hidden.", tone: "success", href: "/report-cards?studentId=other" },
        { id: "comment-child", title: "Withheld comment", body: "Should stay hidden.", tone: "info", href: "/report-cards" },
      ],
    };
    render(<PortalWorkspaceContent mode="notifications" />);
    expect(screen.getByRole("heading", { name: "School updates", level: 1 })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recent notices" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Report card is available/ }).getAttribute("href")).toBe(href);
    expect(screen.queryByText("Unmatched report")).toBeNull();
    expect(screen.queryByText("Withheld comment")).toBeNull();
  });
  it("shows the reminder for an older issued report until the server clears it", () => {
    const href = "/report-cards?studentId=child&sessionId=session&termId=earlier";
    state.workspace = { ...base, selectedResultState: "withheld",
      history: [{ ...base.history[0], issued: true, termId: "earlier", href }],
      notifications: [{ id: "result-reminder-1", title: "Quick reminder: report card available", body: "Open the earlier report.", tone: "warning", href }],
    };
    const view = render(<PortalWorkspaceContent mode="dashboard" />);
    expect(screen.getByRole("link", { name: "Report reminder" }).getAttribute("href")).toBe("/notifications?studentId=child");
    view.rerender(<PortalWorkspaceContent mode="notifications" />);
    expect(screen.getByRole("link", { name: /Quick reminder/ }).getAttribute("href")).toBe(href);
    state.workspace = { ...(state.workspace as PortalWorkspaceData), notifications: [] };
    view.rerender(<PortalWorkspaceContent mode="dashboard" />);
    expect(screen.queryByRole("link", { name: "Report reminder" })).toBeNull();
  });
  it("shows the issued narrative or graded results for the selected period", () => {
    state.workspace = { ...base, history: [{ ...base.history[0], issued: true }], selectedNarrativeReport: {
      issuedAt: 1750000000000, snapshot: { schoolName: "School", studentName: "Ada", admissionNumber: "A-01",
        className: "Nursery", sessionName: "2025", termName: "Term 1",
        subjects: [{ subjectId: "art", name: "Art", order: 0, comment: "Paints carefully." }],
      },
    } };
    const view = render(<PortalWorkspaceContent mode="report-cards" />);
    expect(screen.getByText("Paints carefully.")).toBeTruthy();
    expect(screen.getByText("Print issued report")).toBeTruthy();
    expect(screen.queryByText("Graded results")).toBeNull();
    state.workspace = { ...base, selectedReportMode: "graded", selectedResultState: "released", selectedNarrativeReport: null,
      history: [{ ...base.history[0], mode: "graded", issued: true, totalSubjects: 1, recordedSubjects: 1, pendingSubjects: 0,
        averageScore: 80, totalScore: 80, resultCalculationMode: "standalone" }],
      selectedReportCard: { classId: "class", sessionName: "2025", termName: "Term 1", student: { _id: "child", name: "Ada" } } };
    view.rerender(<PortalWorkspaceContent mode="report-cards" />);
    expect(screen.getByText("Graded results")).toBeTruthy();
    expect(screen.queryByText("Paints carefully.")).toBeNull();
  });
});
