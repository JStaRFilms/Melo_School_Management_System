// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "@school/convex/_generated/dataModel";
import { useResultView } from "./useResultView";

const mutation = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("convex/react", () => ({ useMutation: () => mutation }));
const view = {
  schoolId: "school" as Id<"schools">, studentId: "student" as Id<"students">,
  sessionId: "session" as Id<"academicSessions">, termId: "term" as Id<"academicTerms">,
  reportKind: "graded" as const,
};
let visibility: DocumentVisibilityState;
function show(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}
function advance(duration: number) {
  act(() => vi.advanceTimersByTime(duration));
}

beforeEach(() => {
  vi.useFakeTimers();
  mutation.mockClear();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("records once after more than five uninterrupted visible seconds", () => {
  renderHook(() => useResultView(view));
  advance(3000);
  show("hidden");
  advance(7000);
  expect(mutation).not.toHaveBeenCalled();
  show("visible");
  advance(5000);
  expect(mutation).not.toHaveBeenCalled();
  advance(1);
  expect(mutation).toHaveBeenCalledWith({ ...view, trigger: "dwell" });
  show("hidden");
  show("visible");
  advance(6000);
  expect(mutation).toHaveBeenCalledOnce();
});

it("does not report a stale selection or an unmounted report", () => {
  const { rerender, unmount } = renderHook<() => void, { current: Parameters<typeof useResultView>[0] }>(
    ({ current }) => useResultView(current), { initialProps: { current: view } });
  advance(3000);
  rerender({ current: null });
  advance(6000);
  expect(mutation).not.toHaveBeenCalled();
  const next = { ...view, termId: "other" as Id<"academicTerms">, reportKind: "narrative" as const };
  rerender({ current: next });
  advance(5001);
  expect(mutation).toHaveBeenCalledWith({ ...next, trigger: "dwell" });
  rerender({ current: null });
  rerender({ current: next });
  advance(6000);
  expect(mutation).toHaveBeenCalledOnce();
  rerender({ current: view });
  unmount();
  advance(6000);
  expect(mutation).toHaveBeenCalledOnce();
});
