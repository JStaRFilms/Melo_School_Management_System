import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import ExtrasPage from "../app/assessments/report-card-extras/page";
import type { ExtrasEntry } from "../app/assessments/report-card-extras/components/types";

const entry: ExtrasEntry = {
  studentId: "student-b", studentName: "Pupil B", classId: "class-b", termId: "term-b", sessionId: "session-b", canEdit: true,
  bundles: [{ _id: "attendance", name: "Attendance", description: null, sections: [{ id: "days", label: "School days", fields: [{
    id: "present", label: "Days present", canEdit: true, type: "number", source: "admin_manual", systemKey: null,
    helperText: null, printable: false, scaleOptions: [],
    value: { textValue: null, numberValue: 52, booleanValue: null, scaleOptionId: null, printValue: "52" },
  }] }] }],
};

const mocks = vi.hoisted(() => ({
  branch: "branch-b", canEdit: true, params: new URLSearchParams(), query: vi.fn(), save: vi.fn(), replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }), useSearchParams: () => mocks.params,
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({ workspaceAccess: mocks.branch
    ? { state: "ready", branch: { schoolId: mocks.branch }, effectiveCapabilities: mocks.canEdit ? ["academic.assessments.enter"] : [] }
    : { state: "loading" } }),
}));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useMutation: () => mocks.save }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.branch = "branch-b";
  mocks.canEdit = true;
  mocks.save.mockReset().mockResolvedValue(null);
  mocks.params = new URLSearchParams("schoolId=branch-b&sessionId=session-b&termId=term-b&classId=class-b&studentId=student-b");
  mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: { schoolId?: string } | "skip") => {
    const ref = getFunctionName(reference);
    if (args === "skip") return undefined;
    if (ref.endsWith("getAdminSessions")) return [{ id: "session-b", name: "Session B" }];
    if (ref.endsWith("getTermsBySession")) return [{ id: "term-b", name: "Term B" }];
    if (ref.endsWith("getAllClasses")) return [{ id: "class-b", name: "Class B" }];
    if (ref.endsWith("getStudentsForReportCardBatch")) return [{ studentId: "student-b", studentName: "Pupil B", admissionNumber: "B-1" }];
    if (ref.endsWith("getStudentReportCardExtrasEntry")) return entry;
  });
});

describe("Admin report fields", () => {
  it("uses the workspace branch for all reads and keeps it in selector and report-card links", async () => {
    render(<ExtrasPage />);
    for (const name of ["getAdminSessions", "getTermsBySession", "getAllClasses", "getStudentsForReportCardBatch", "getStudentReportCardExtrasEntry"]) {
      expect(mocks.query.mock.calls.map(([ref, args]) => [getFunctionName(ref), args])).toContainEqual([expect.stringContaining(name), expect.objectContaining({ schoolId: "branch-b" })]);
    }
    const report = new URL(screen.getByRole("link", { name: "Report card" }).getAttribute("href")!, "http://localhost");
    expect(report.searchParams.get("schoolId")).toBe("branch-b");
    expect(new URL(report.searchParams.get("returnTo")!, "http://localhost").searchParams.get("schoolId")).toBe("branch-b");
    fireEvent.change(screen.getByLabelText("Days present"), { target: { value: "53" } });
    fireEvent.click(screen.getByRole("button", { name: "Save report fields" }));
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "branch-b", studentId: "student-b",
      bundleValues: [{ bundleId: "attendance", values: [{ fieldId: "present", numberValue: 53, textValue: null, booleanValue: null, scaleOptionId: null }] }],
    }));
    await screen.findByText("Report fields saved.");
    fireEvent.change(screen.getByLabelText("Student"), { target: { value: "" } });
    expect(new URLSearchParams(mocks.replace.mock.calls.at(-1)![0].slice(1)).get("schoolId")).toBe("branch-b");
  });

  it("skips reads for a mismatched URL or while workspace access is loading", () => {
    mocks.params.set("schoolId", "branch-a");
    const view = render(<ExtrasPage />);
    expect(screen.getByText(/different branch/)).toBeInTheDocument();
    expect(mocks.query).toHaveBeenCalledTimes(5);
    expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);
    mocks.query.mockClear();
    mocks.branch = "";
    view.rerender(<ExtrasPage />);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Days present")).not.toBeInTheDocument();
  });

  it("clears the old tuple and stale editor when switching workspace branches", () => {
    const view = render(<ExtrasPage />);
    expect(screen.getByLabelText("Days present")).toHaveValue(52);
    mocks.query.mockClear();
    mocks.branch = "branch-a";
    view.rerender(<ExtrasPage />);
    expect(screen.queryByLabelText("Days present")).not.toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledWith("/assessments/report-card-extras");
    expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);
  });

  it("shows one scoped header and waits for confirmation before marking edits saved", async () => {
    let confirmSave: () => void = () => {};
    mocks.save.mockReturnValue(new Promise<void>((resolve) => { confirmSave = resolve; }));
    render(<ExtrasPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Class B · Pupil B · Term B · Session B")).toBeVisible();
    expect(screen.getByRole("group", { name: "Choose a student for report fields" })).toBeVisible();
    const save = screen.getByRole("button", { name: "Save report fields" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Days present"), { target: { value: "53" } });
    fireEvent.click(save);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.queryByText("Report fields saved.")).not.toBeInTheDocument();
    await act(async () => { confirmSave(); });
    expect(screen.getByRole("status")).toHaveTextContent("Report fields saved.");
  });

  it("keeps report fields read-only when the workspace does not allow editing", () => {
    mocks.canEdit = false;
    render(<ExtrasPage />);
    expect(screen.getByText("52")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("read-only");
    expect(screen.queryByRole("button", { name: "Save report fields" })).not.toBeInTheDocument();
  });
});
