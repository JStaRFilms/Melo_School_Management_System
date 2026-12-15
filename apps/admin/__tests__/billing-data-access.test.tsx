import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useBillingData } from "../app/billing/hooks/useBillingData";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("convex/react", () => ({ useQuery: mocks.query }));

beforeEach(() => {
  mocks.query.mockReset();
  mocks.query.mockReturnValue(undefined);
});

it("only loads sessions and terms while the bulk invoice inspector is open", () => {
  const filters = { classId: "", sessionId: "", termId: "", status: "", search: "" } as const;
  const { rerender } = renderHook(({ open }) =>
    useBillingData(filters, { sessionId: "chosen-session" }, true, true, false, open),
  { initialProps: { open: false } });
  expect(mocks.query).toHaveBeenCalledWith("functions/billing:getBillingDashboard", expect.objectContaining({ omitDiagnosticRows: true }));
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/academicSetup:listSessions", "skip");
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/academicSetup:listTermsBySession", "skip");
  rerender({ open: true });
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/academicSetup:listSessions", {});
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/academicSetup:listTermsBySession", { sessionId: "chosen-session" });
});

it("skips admin-only academic selectors for a delegated billing manager", () => {
  renderHook(() => useBillingData(
    { classId: "", sessionId: "", termId: "", status: "", search: "" },
    { sessionId: "chosen-session" },
    false,
    true,
  ));

  expect(mocks.query.mock.calls.find(
    ([name]) => name === "functions/billing:getBillingDashboard",
  )?.[1]).not.toBe("skip");
  expect(mocks.query.mock.calls.find(
    ([name]) => name === "functions/academic/academicSetup:listClasses",
  )?.[1]).toBe("skip");
  expect(mocks.query.mock.calls.find(
    ([name]) => name === "functions/academic/academicSetup:listSessions",
  )?.[1]).toBe("skip");
  expect(mocks.query.mock.calls.find(
    ([name]) => name === "functions/academic/academicSetup:listTermsBySession",
  )?.[1]).toBe("skip");
  expect(mocks.query.mock.calls.find(
    ([name]) => name === "functions/billing:listFeePlanClassOptions",
  )?.[1]).not.toBe("skip");
});
