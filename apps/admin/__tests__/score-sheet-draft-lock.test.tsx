import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { DepartureGuardProvider } from "@school/shared/drafts";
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
  if (name.endsWith(":getExamEntrySheet")) return { roster: [{ studentId: "student1", studentName: "Ada", assessmentRecord: state.existing ? { _id: "record1", updatedAt: 1, ca1: 10, ca2: 10, ca3: 10, examRawScore: 0, examScoreEntered: false } : null }], gradingBands: [],
    settings: { examInputMode: "raw40", ca1Max: 20, ca2Max: 20, ca3Max: state.version ? 10 : 20, examRawMax: state.version ? 80 : 40, examContributionMax: state.version ? 50 : 40, sessionPolicyVersion: state.version },
    editingState: { canEdit: !state.locked, hasPolicy: true, message: state.locked ? "Locked" : "Open" } };
  if (name.endsWith(":getSubjectsByClass")) return [{ id: "sub1", name: "Math" }];
  return undefined;
}, useMutation: () => state.save }));
vi.mock("../app/assessments/results/entry/components/AdminSelectionBar", () => ({ AdminSelectionBar: () => null }));
vi.mock("../app/assessments/results/entry/components/AdminRosterGrid", () => ({ AdminRosterGrid: ({ draftScores, onScoreChange }: { draftScores: Map<string, { examRawScore?: number }>; onScoreChange: (id: string, field: "examRawScore" | "ca1", value: number) => void }) => <><button onClick={() => onScoreChange("student1", "examRawScore", 35)}>Enter 35</button><button onClick={() => onScoreChange("student1", "ca1", 12)}>Enter CA</button><button onClick={() => onScoreChange("student1", "examRawScore", 0)}>Enter zero</button><span>Draft: {draftScores.get("student1")?.examRawScore ?? "empty"}</span></> }));
vi.mock("../app/assessments/results/entry/components/AdminSaveActionBar", () => ({ AdminSaveActionBar: ({ isEditingLocked, onSave }: { isEditingLocked: boolean; onSave: () => Promise<unknown> }) => <button disabled={isEditingLocked} onClick={() => void onSave().catch(() => {})}>Save scores</button> }));
vi.mock("@/components/ui/AdminHeader", () => ({ AdminHeader: () => null }));
vi.mock("@school/shared/toast", () => ({ appToast: { info: vi.fn(), warning: vi.fn(), success: vi.fn() } }));

beforeEach(() => { state.locked = false; state.version = 0; state.existing = false; state.save.mockReset(); window.sessionStorage.clear(); });
afterEach(cleanup);
describe("admin score draft during scan lock", () => {
  it.each([["Enter CA", false], ["Enter zero", true]] as const)("%s saves the exam entry status", async (action, examScoreEntered) => {
    state.existing = true;
    state.save.mockResolvedValue({ created: 0, updated: 1, errors: [] });
    render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    fireEvent.click(screen.getByRole("button", { name: action }));
    fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
    await waitFor(() => expect(state.save).toHaveBeenCalledWith(expect.objectContaining({ schoolId: "school1", records: [expect.objectContaining({ examRawScore: 0, examScoreEntered })] })));
  });
  it("keeps the draft after an unmount and blocks saving until unlocked and reviewed", () => {
    const view = render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    fireEvent.click(screen.getByRole("button", { name: "Enter 35" }));
    expect(screen.getByText("Draft: 35")).toBeTruthy();
    view.unmount();
    state.locked = true;
    state.version = 1;
    const recovered = render(<AdminScoreEntryPage />, { wrapper: DepartureGuardProvider });
    expect(screen.getByText("Draft: 35")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save scores" }).hasAttribute("disabled")).toBe(true);
    state.locked = false;
    recovered.rerender(<AdminScoreEntryPage />);
    expect(screen.getByText(/scoring policy changed while this draft was unsaved/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I reviewed this draft" }));
    expect(screen.queryByText(/scoring policy changed while this draft was unsaved/)).toBeNull();
  });
});
