import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminScoreEntryPage from "../app/assessments/results/entry/page";
import { SessionScoringEditor } from "../app/assessments/setup/exam-recording/components/SessionScoringEditor";
import { DepartureGuardProvider, scoreSheetDraftKey } from "@school/shared/drafts";

const state = vi.hoisted(() => ({
  schoolId: "branch-school",
  calls: [] as Array<{ name: string; args: unknown }>,
  saves: [] as unknown[],
  linkParams: "",
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "owner" } }, workspaceAccess: {
  state: "ready", branch: { schoolId: state.schoolId },
} }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminNavigation: () => ({
  pathname: "/assessments/results/entry", access: { state: "ready", branch: { schoolId: state.schoolId },
    compatibility: { permissionManaged: true }, effectiveCapabilities: ["academic.report_cards.preview"] },
  sections: [{ href: "/assessments/report-cards", label: "Report Cards", classContext: 3 }],
}) }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
// These are the query parameters carried by an invalid-score example's correction link.
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(state.linkParams) }));
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(reference);
    state.calls.push({ name, args });
    if (name.endsWith(":getSessionScoringPolicy")) return { policy: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 40, examContributionMax: 40 }, version: 0, source: "legacy" };
    if (name.endsWith(":getSessionScoringJob")) return { phase: "invalid", policy: { ca1Max: 20, ca2Max: 20, ca3Max: 10, examRawMax: 80, examContributionMax: 50 },
      before: { ca1Max: 20, ca2Max: 20, ca3Max: 20, examRawMax: 40, examContributionMax: 40 },
      expectedVersion: 0, scanned: 1, invalidCount: 1, updated: 0, invalidExamples: [{ recordId: "record1", studentId: "branch-student",
        termId: "branch-term", classId: "branch-class", subjectId: "branch-subject", field: "ca3", message: "Over limit" }] };
    if (name.endsWith(":getAdminSessions")) return [{ id: "branch-session", name: "Branch Session" }];
    if (name.endsWith(":getTermsBySession")) return [{ id: "branch-term", name: "Branch Term" }];
    if (name.endsWith(":getAllClasses")) return [{ id: "branch-class", name: "Branch Class" }];
    if (name.endsWith(":getSubjectsByClass")) return [{ id: "branch-subject", name: "Math" }];
    if (name.endsWith(":getEntryClassMode")) return { mode: "graded", canEnterNarrative: false };
    if (name.endsWith(":getExamEntrySheet")) return {
      roster: [{ studentId: "branch-student", studentName: "Ada", assessmentRecord: {
        _id: "branch-record", updatedAt: 1, ca1: 10, ca2: 10, ca3: 15, examRawScore: 30,
      } }], gradingBands: [],
      settings: { examInputMode: "raw40", ca1Max: 20, ca2Max: 20, ca3Max: 20,
        examRawMax: 40, examContributionMax: 40, sessionPolicyVersion: 0 },
      editingState: { canEdit: true, hasPolicy: true, message: "Open" },
    };
    return undefined;
  },
  useMutation: () => async (args: unknown) => { state.saves.push(args); return { updated: 1, created: 0, errors: [] }; },
}));
vi.mock("../app/assessments/results/entry/components/AdminSelectionBar", () => ({ AdminSelectionBar: () => null }));
vi.mock("../app/assessments/results/entry/components/AdminRosterGrid", () => ({ AdminRosterGrid: ({ onScoreChange }: {
  onScoreChange: (id: string, field: "ca3", value: number) => void;
}) => <button onClick={() => onScoreChange("branch-student", "ca3", 8)}>Correct Ada&apos;s score</button> }));
vi.mock("../app/assessments/results/entry/components/AdminSaveActionBar", () => ({ AdminSaveActionBar: ({ onSave }: {
  onSave: () => Promise<unknown>;
}) => <button onClick={() => void onSave()}>Save scores</button> }));
vi.mock("@/components/ui/AdminHeader", () => ({ AdminHeader: () => null }));
vi.mock("@school/shared/toast", () => ({ appToast: { info: vi.fn(), warning: vi.fn() } }));

beforeEach(() => { state.calls = []; state.saves = []; state.linkParams = ""; window.sessionStorage.clear(); });
afterEach(cleanup);

it("follows a non-default branch invalid-score link and saves the corrected row in that branch", async () => {
  const editor = render(<DepartureGuardProvider><SessionScoringEditor sessionId={"branch-session" as never} /></DepartureGuardProvider>);
  const link = await screen.findByRole("link", { name: "Open the student score sheet" });
  state.linkParams = new URL(link.getAttribute("href")!, "http://localhost").search.slice(1);
  expect(new URLSearchParams(state.linkParams).get("studentId")).toBe("branch-student");
  editor.unmount();
  state.calls = [];
  render(<DepartureGuardProvider><AdminScoreEntryPage /></DepartureGuardProvider>);
  expect(state.calls).toContainEqual({ name: "functions/academic/adminSelectors:getAdminSessions", args: { schoolId: "branch-school" } });
  expect(state.calls).toContainEqual({ name: "functions/academic/adminSelectors:getTermsBySession", args: { schoolId: "branch-school", sessionId: "branch-session", excludeArchived: true } });
  expect(state.calls).toContainEqual({ name: "functions/academic/adminSelectors:getAllClasses", args: { schoolId: "branch-school" } });
  expect(state.calls).toContainEqual({ name: "functions/academic/adminSelectors:getSubjectsByClass", args: { schoolId: "branch-school", classId: "branch-class" } });
  expect(state.calls).toContainEqual({ name: "functions/academic/narrativeReports:getEntryClassMode", args: { schoolId: "branch-school", sessionId: "branch-session", classId: "branch-class" } });
  expect(state.calls).toContainEqual({ name: "functions/academic/assessmentRecords:getExamEntrySheet", args: {
    schoolId: "branch-school", sessionId: "branch-session", termId: "branch-term", classId: "branch-class", subjectId: "branch-subject", refreshKey: expect.any(Number),
  } });
  fireEvent.click(screen.getByRole("button", { name: "Correct Ada's score" }));
  fireEvent.click(screen.getByRole("button", { name: "Save scores" }));
  await waitFor(() => expect(state.saves).toEqual([{ schoolId: "branch-school", sessionId: "branch-session", termId: "branch-term",
    classId: "branch-class", subjectId: "branch-subject", records: [{ studentId: "branch-student", ca1: 10, ca2: 10, ca3: 8, examRawScore: 30, examScoreEntered: true, expectedRow: { id: "branch-record", updatedAt: 1, ca1: 10, ca2: 10, ca3: 15, examRawScore: 30 } }] }]));
});

it("keeps a dirty draft when staff cancel leaving via a class tab", async () => {
  state.linkParams = "schoolId=branch-school&sessionId=branch-session&termId=branch-term&classId=branch-class&subjectId=branch-subject";
  render(<DepartureGuardProvider><AdminScoreEntryPage /></DepartureGuardProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Correct Ada's score" }));
  const key = scoreSheetDraftKey("branch-school:owner", "branch-session", "branch-term", "branch-class", "branch-subject")!;
  const [link] = screen.getAllByRole("link", { name: "Report Cards" });
  expect(link.getAttribute("href")).toBe("/assessments/report-cards?schoolId=branch-school&classId=branch-class&sessionId=branch-session&termId=branch-term");
  expect(fireEvent.click(link)).toBe(false);
  await screen.findByRole("button", { name: "Save draft and leave" });
  fireEvent.click(screen.getByRole("button", { name: /stay/i }));
  expect(screen.queryByRole("button", { name: "Save draft and leave" })).toBeNull();
  expect(window.sessionStorage.getItem(key)).toContain('"ca3":8');
  expect(state.saves).toHaveLength(0);
});

it.each([
  ["schoolId=other&sessionId=branch-session&termId=branch-term&classId=branch-class", ":getAdminSessions"],
  ["schoolId=branch-school&sessionId=other-session&termId=branch-term&classId=branch-class", ":getTermsBySession"],
  ["schoolId=branch-school&sessionId=branch-session&termId=other-term&classId=branch-class", ":getExamEntrySheet"],
  ["schoolId=branch-school&sessionId=branch-session&termId=branch-term&classId=other-class", ":getSubjectsByClass"],
])("does not start a scoped read for an unavailable score selection: %s", (query, forbiddenRead) => {
  state.linkParams = query;
  render(<DepartureGuardProvider><AdminScoreEntryPage /></DepartureGuardProvider>);
  expect(screen.getByText(/isn’t available in your branch/)).toBeTruthy();
  expect(state.calls.some(call => call.name.endsWith(forbiddenRead) && call.args !== "skip")).toBe(false);
});
