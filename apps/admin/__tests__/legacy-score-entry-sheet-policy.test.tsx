import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AdminScoreEntryPage from "../app/assessments/results/entry/page";
import { DepartureGuardProvider } from "@school/shared/drafts";

const state = vi.hoisted(() => ({ saves: [] as unknown[] }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "owner" } }, workspaceAccess: { state: "ready", branch: { schoolId: "school1" } } }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("sessionId=session1&termId=term1&classId=class1&subjectId=subject1") }));
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(reference);
    if (name.endsWith(":getAdminSessions")) return [{ id: "session1", name: "Session" }];
    if (name.endsWith(":getTermsBySession")) return [{ id: "term1", name: "Term" }];
    if (name.endsWith(":getAllClasses")) return [{ id: "class1", name: "Class" }];
    if (name.endsWith(":getSubjectsByClass")) return [{ id: "subject1", name: "Math" }];
    if (name.endsWith(":getEntryClassMode")) return { mode: "graded", canEnterNarrative: false };
    if (name.endsWith(":getExamEntrySheet")) return {
      roster: [{ studentId: "student1", studentName: "Ada", assessmentRecord: null }], gradingBands: [],
      settings: { examInputMode: "raw40", ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50, sessionPolicyVersion: 0 },
      editingState: { canEdit: true, hasPolicy: true, message: "Open" },
    };
    return undefined;
  },
  useMutation: () => async (args: unknown) => { state.saves.push(args); return { updated: 0, created: 1, errors: [] }; },
}));
vi.mock("../app/assessments/results/entry/components/AdminSelectionBar", () => ({ AdminSelectionBar: () => null }));
vi.mock("@school/shared/toast", () => ({ appToast: { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() } }));

afterEach(() => { cleanup(); window.sessionStorage.clear(); state.saves = []; });

it("renders and saves a new raw /80 row under the legacy version-zero sheet policy", async () => {
  render(<DepartureGuardProvider><AdminScoreEntryPage /></DepartureGuardProvider>);
  expect(screen.getByRole("columnheader", { name: /^exam \/80$/i })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: /^scaled exam \/50$/i })).toBeTruthy();
  for (const [field, value] of [["CA1", "20"], ["CA2", "20"], ["CA3", "10"], ["exam", "80"]]) {
    fireEvent.change(screen.getAllByRole("textbox", { name: `Ada ${field} score out of ${field === "CA3" ? 10 : field === "exam" ? 80 : 20}` })[0], { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
  await waitFor(() => expect(state.saves).toHaveLength(1));
  expect(state.saves[0]).toMatchObject({ schoolId: "school1", records: [{ studentId: "student1", ca1: 20, ca2: 20, ca3: 10, examRawScore: 80, expectedRow: null }] });
});

it("finds a learner without discarding the active score draft", () => {
  const { showModal, close } = HTMLDialogElement.prototype;
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  try {
    render(<DepartureGuardProvider><AdminScoreEntryPage /></DepartureGuardProvider>);
    const input = screen.getAllByRole("textbox", { name: "Ada CA1 score out of 20" })[1];
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Find student" })[1]);
    const dialog = within(screen.getByRole("dialog", { name: "Find student" }));
    const search = dialog.getByRole("searchbox", { name: "Student name" });
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(dialog.getByRole("status")).toHaveTextContent("No students match");
    fireEvent.change(search, { target: { value: "ada" } });
    fireEvent.click(dialog.getByRole("button", { name: "Ada" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(input).toHaveValue("12");
    expect(state.saves).toHaveLength(0);
  } finally {
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
  }
});
