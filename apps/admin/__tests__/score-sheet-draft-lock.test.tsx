import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { DepartureGuardProvider } from "@school/shared/drafts";
import { appToast } from "@school/shared/toast";
import AdminScoreEntryPage from "../app/assessments/results/entry/page";

const state = vi.hoisted(() => ({ locked: false, version: 0, existing: false, save: vi.fn() }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "admin1" } }, workspaceAccess: { state: "ready", branch: { schoolId: "school1" } } }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminNavigation: () => ({ pathname: "/assessments/results/entry", sections: [] }) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams("sessionId=s1&termId=t1&classId=c1&subjectId=sub1&studentId=student1") }));
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  if (args === "skip") return undefined;
  const name = getFunctionName(ref);
  if (name.endsWith(":getAdminSessions")) return [{ id: "s1", name: "Session" }];
  if (name.endsWith(":getTermsBySession")) return [{ id: "t1", name: "Term" }];
  if (name.endsWith(":getAllClasses")) return [{ id: "c1", name: "Class" }];
  if (name.endsWith(":getEntryClassMode")) return { mode: "graded", canEnterNarrative: false };
  if (name.endsWith(":getExamEntrySheet")) return { roster: [{ studentId: "student1", studentName: "Ada", assessmentRecord: state.existing ? { _id: "record1", updatedAt: 1, ca1: 0, ca2: 10, ca3: 10, examRawScore: 0, examScoreEntered: false } : null }], gradingBands: [],
    settings: { examInputMode: "raw40", ca1Max: 20, ca2Max: 20, ca3Max: state.version ? 10 : 20, examRawMax: state.version ? 80 : 40, examContributionMax: state.version ? 50 : 40, sessionPolicyVersion: state.version },
    editingState: { canEdit: !state.locked, hasPolicy: true, message: state.locked ? "Locked" : "Open" } };
  if (name.endsWith(":getSubjectsByClass")) return [{ id: "sub1", name: "Math" }];
  return undefined;
}, useMutation: () => state.save }));
vi.mock("../app/assessments/results/entry/components/AdminSelectionBar", () => ({ AdminSelectionBar: () => null }));
vi.mock("@/components/ui/AdminHeader", () => ({ AdminHeader: () => null }));
vi.mock("@school/shared/toast", () => ({ appToast: { warning: vi.fn(), success: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  state.locked = false;
  state.version = 0;
  state.existing = false;
  state.save.mockReset();
  window.sessionStorage.clear();
});
afterEach(cleanup);

function scoreField(field: "ca1" | "ca2" | "examRawScore") {
  const input = document.getElementById(`score-mobile-student1-${field}`);
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing mobile ${field} input`);
  return input;
}

function changeScore(field: "ca1" | "ca2" | "examRawScore", value: string) {
  const input = scoreField(field);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}
describe("admin score draft during scan lock", () => {
  it.each([["ca1", "12", false], ["examRawScore", "0", true]] as const)("editing %s preserves the exam entry status", async (field, value, examScoreEntered) => {
    state.existing = true;
    state.save.mockResolvedValue({ created: 0, updated: 1, errors: [] });
    render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    changeScore(field, value);
    fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
    await waitFor(() => expect(state.save).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school1", records: [expect.objectContaining({ examRawScore: 0, examScoreEntered })] })));
  });
  it("keeps the draft after an unmount and blocks saving until unlocked and reviewed", () => {
    const view = render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    changeScore("examRawScore", "35");
    expect(scoreField("examRawScore")).toHaveValue("35");
    view.unmount();
    state.locked = true;
    state.version = 1;
    const recovered = render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    expect(scoreField("examRawScore")).toHaveValue("35");
    expect(screen.getByRole("button", { name: "Editing locked" })).toBeDisabled();
    state.locked = false;
    recovered.rerender(<AdminScoreEntryPage />);
    expect(screen.getByText(/scoring policy changed while this draft was unsaved/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I reviewed this draft" }));
    expect(screen.queryByText(/scoring policy changed while this draft was unsaved/)).toBeNull();
  });
});

it("keeps recovery in the save bar, restores the exact score and waits for confirmation", async () => {
  state.existing = true;
  state.save.mockResolvedValue({ created: 0, updated: 1, errors: [] });
  const view = render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
  changeScore("ca1", "");
  changeScore("ca2", "21.25");

  const bar = within(screen.getByRole("group", { name: "Score saving" }));
  expect(bar.getByRole("status")).toHaveTextContent("CA 1 cleared for Ada. Restore 0");
  expect(scoreField("ca1")).toBeVisible();
  expect(scoreField("ca1")).toHaveValue("");
  expect(bar.getByRole("button", { name: "Save scores" })).toBeDisabled();

  state.locked = true;
  view.rerender(<AdminScoreEntryPage />);
  expect(bar.getByRole("button", { name: "Restore previous score" })).toBeDisabled();
  state.locked = false;
  view.rerender(<AdminScoreEntryPage />);
  fireEvent.click(bar.getByRole("button", { name: "Restore previous score" }));
  expect(bar.queryByRole("button", { name: "Restore previous score" })).not.toBeInTheDocument();
  expect(scoreField("ca1")).toHaveFocus();
  expect(scoreField("ca1")).toHaveValue("0");
  expect(scoreField("ca2")).toHaveValue("21.25");
  expect(scoreField("ca2")).toHaveAttribute("aria-invalid", "true");
  expect(state.save).not.toHaveBeenCalled();
  fireEvent.click(bar.getByRole("button", { name: "Check scores" }));
  await waitFor(() => expect(bar.getByRole("button", { name: "Check scores" })).toBeEnabled());
  expect(state.save).not.toHaveBeenCalled();

  changeScore("ca2", "12.25");
  fireEvent.click(bar.getByRole("button", { name: "Save scores" }));
  expect(bar.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(appToast.success).not.toHaveBeenCalled();
  expect(scoreField("ca2")).toHaveValue("12.25");
  await waitFor(() => expect(appToast.success).toHaveBeenCalledTimes(1));
  expect(state.save).toHaveBeenCalledTimes(1);
  expect(state.save).toHaveBeenCalledWith(expect.objectContaining({ records: [expect.objectContaining({
    ca1: 0, ca2: 12.25, examRawScore: 0, examScoreEntered: false,
  })] }));
  expect(bar.getByRole("button", { name: "Save scores" })).toBeDisabled();
});
