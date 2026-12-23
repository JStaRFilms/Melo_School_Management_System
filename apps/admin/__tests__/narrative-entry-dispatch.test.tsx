// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import AdminScoreEntryPage from "../app/assessments/results/entry/page";

const state = vi.hoisted(() => ({
  entry: { mode: "graded", canEnterNarrative: false } as { mode: "graded" | "narrative"; canEnterNarrative: boolean },
  options: [{ id: "art", name: "Art" }] as { id: string; name: string }[] | undefined,
  gradedOptions: [{ id: "art", name: "Art" }] as { id: string; name: string }[] | undefined,
  refreshBoundaries: [] as number[],
  calls: [] as Array<{ name: string; args: unknown }>,
}));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ session: { user: { id: "owner" } }, workspaceAccess: { state: "ready", branch: { schoolId: "branch-school" } } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("sessionId=session&termId=term&classId=class&subjectId=art") }));
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(reference);
    state.calls.push({ name, args });
    if (args === "skip") return undefined;
    if (name.endsWith("getEntryClassMode")) return state.entry;
    if (name.endsWith("getSubjectOptions")) return state.options;
    if (name.endsWith("getSheet")) return [];
    if (name.endsWith("getAdminSessions")) return [{ id: "session", name: "2025" }];
    if (name.endsWith("getAllClasses")) return [{ id: "class", name: "Nursery" }];
    if (name.endsWith("getTermsBySession")) return [{ id: "term", name: "First" }];
    if (name.endsWith("getSubjectsByClass")) return state.gradedOptions;
    if (name.endsWith("getExamEntrySheet")) {
      const asOf = (args as { asOf?: number }).asOf ?? Date.now();
      const nextRefreshAt = state.refreshBoundaries.find((boundary) => boundary > asOf) ?? null;
      return {
        roster: [],
        settings: null,
        gradingBands: [],
        editingState: {
          hasPolicy: state.refreshBoundaries.length > 0,
          canEdit: true,
          lockReason: null,
          message: "Open",
          isWithinEditingWindow: true,
          isFinalized: false,
          evaluatedAt: asOf,
        },
        nextRefreshAt,
      };
    }
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock("@/components/ui/AdminHeader", () => ({ AdminHeader: () => null }));
vi.mock("../app/assessments/results/entry/components/AdminSelectionBar", () => ({ AdminSelectionBar: () => <p>Graded selector</p> }));
vi.mock("../app/assessments/results/entry/components/AdminRosterGrid", () => ({ AdminRosterGrid: () => null }));
afterEach(() => { cleanup(); state.calls.length = 0; state.options = [{ id: "art", name: "Art" }]; state.gradedOptions = [{ id: "art", name: "Art" }]; state.refreshBoundaries = []; });

it("keeps a stable asOf timestamp and refreshes only at server nextRefreshAt boundaries with timer cleanup", () => {
  vi.useFakeTimers();
  const baseTime = new Date("2026-10-11T12:30:00Z").getTime();
  vi.setSystemTime(baseTime);
  const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
  state.entry = { mode: "graded", canEnterNarrative: false };
  state.refreshBoundaries = [baseTime + 120_000, baseTime + 300_001];
  const view = render(<AdminScoreEntryPage />);
  const sheetArgs = () => state.calls.filter(call => call.name.endsWith("getExamEntrySheet")).at(-1)?.args;
  try {
    const initial = sheetArgs();
    expect(initial).toEqual({
      schoolId: "branch-school",
      asOf: baseTime,
      sessionId: "session",
      termId: "term",
      classId: "class",
      subjectId: "art",
    });
    act(() => { vi.advanceTimersByTime(119_999); });
    view.rerender(<AdminScoreEntryPage />);
    expect(sheetArgs()).toEqual(initial);
    act(() => { vi.advanceTimersByTime(1); });
    const afterStart = sheetArgs();
    expect(afterStart).toEqual(expect.objectContaining({
      schoolId: "branch-school",
      asOf: baseTime + 120_000,
      sessionId: "session",
      termId: "term",
      classId: "class",
      subjectId: "art",
    }));
    // Leaving graded mode cancels the pending deadline timer and skips the query.
    state.entry = { mode: "narrative", canEnterNarrative: false };
    view.rerender(<AdminScoreEntryPage />);
    expect(sheetArgs()).toBe("skip");
    expect(clearTimeoutSpy).toHaveBeenCalled();
    // Returning to graded mode advances asOf immediately (never reusing a stale pre-deadline cache key), and unmount cleans up the timer.
    act(() => { vi.advanceTimersByTime(60_000); });
    state.entry = { mode: "graded", canEnterNarrative: false };
    view.rerender(<AdminScoreEntryPage />);
    expect((sheetArgs() as { asOf: number }).asOf).toBeGreaterThan((afterStart as { asOf: number }).asOf);
    const callsBeforeUnmount = state.calls.length;
    view.unmount();
    act(() => { vi.advanceTimersByTime(300_001); });
    expect(state.calls).toHaveLength(callsBeforeUnmount);
  } finally {
    view.unmount();
    clearTimeoutSpy.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps the existing graded entry available to an exam officer", () => {
  state.entry = { mode: "graded", canEnterNarrative: false };
  render(<AdminScoreEntryPage />);
  expect(screen.getByText("Graded selector")).toBeTruthy();
  expect(state.calls.find(call => call.name.endsWith("getEntryClassMode"))?.args).toEqual({ schoolId: "branch-school", classId: "class", sessionId: "session" });
  expect(state.calls.some(call => call.name.endsWith("getExamEntrySheet") && call.args !== "skip")).toBe(true);
  expect(state.calls.some(call => call.name.endsWith("getSheet") && call.args !== "skip")).toBe(false);
});
it("waits for graded subject options and keeps a stale subject away from the score-sheet query", () => {
  state.entry = { mode: "graded", canEnterNarrative: false };
  state.gradedOptions = undefined;
  const view = render(<AdminScoreEntryPage />);
  expect(state.calls.filter(call => call.name.endsWith("getExamEntrySheet")).every(call => call.args === "skip")).toBe(true);
  expect(screen.getByRole("status").textContent).toMatch(/Loading available subjects/);
  state.gradedOptions = [{ id: "music", name: "Music" }];
  view.rerender(<AdminScoreEntryPage />);
  expect(screen.getByText("Graded selector")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toMatch(/Choose an available subject/);
  expect(state.calls.filter(call => call.name.endsWith("getExamEntrySheet")).every(call => call.args === "skip")).toBe(true);
  state.gradedOptions = [{ id: "art", name: "Art" }];
  view.rerender(<AdminScoreEntryPage />);
  expect(state.calls.some(call => call.name.endsWith("getExamEntrySheet") && call.args !== "skip")).toBe(true);
});
it("does not mount narrative entry for an exam officer without preview permission", () => {
  state.entry = { mode: "narrative", canEnterNarrative: false };
  render(<AdminScoreEntryPage />);
  expect(screen.getByRole("alert").textContent).toMatch(/report preview permission/);
  expect(state.calls.some(call => call.name.endsWith("getSubjectOptions") || call.name.endsWith("getSheet") && call.args !== "skip")).toBe(false);
  expect(state.calls.some(call => call.name.endsWith("getExamEntrySheet") && call.args !== "skip")).toBe(false);
});
it("mounts the narrative sheet only when entry access is granted", () => {
  state.entry = { mode: "narrative", canEnterNarrative: true };
  render(<AdminScoreEntryPage />);
  expect(screen.getByText("Subject comments")).toBeTruthy();
  expect(state.calls).toContainEqual({ name: "functions/academic/narrativeEntrySheet:getSubjectOptions", args: { schoolId: "branch-school", classId: "class", sessionId: "session", termId: "term" } });
  expect(state.calls).toContainEqual({ name: "functions/academic/narrativeEntrySheet:getSheet", args: { schoolId: "branch-school", classId: "class", sessionId: "session", termId: "term", subjectId: "art" } });
  expect(state.calls.some(call => call.name.endsWith("getSheet") && call.args !== "skip")).toBe(true);
  expect(state.calls.some(call => call.name.endsWith("getExamEntrySheet") && call.args !== "skip")).toBe(false);
});
it("waits for subject options then shows unavailable subject guidance without reading a draft", () => {
  state.entry = { mode: "narrative", canEnterNarrative: true };
  state.options = undefined;
  const view = render(<AdminScoreEntryPage />);
  expect(state.calls.find(call => call.name.endsWith("getSheet"))?.args).toBe("skip");
  state.options = [{ id: "music", name: "Music" }];
  view.rerender(<AdminScoreEntryPage />);
  expect(screen.getByRole("alert").textContent).toMatch(/Subject unavailable. Choose another subject/);
  expect(state.calls.filter(call => call.name.endsWith("getSheet")).every(call => call.args === "skip")).toBe(true);
});
