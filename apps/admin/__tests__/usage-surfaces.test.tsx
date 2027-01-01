import { cleanup, fireEvent, render as renderPage, screen, waitFor } from "@testing-library/react";
import { DepartureGuardProvider } from "@school/shared/drafts";
const render = (page: React.ReactElement) => renderPage(page, { wrapper: DepartureGuardProvider });
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import Usage from "../app/billing/usage/page";
const state = vi.hoisted(() => ({ allowed: true as boolean | undefined, populated: false, activeCycle: false, mutate: vi.fn() }));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess:
      state.allowed === undefined
        ? undefined
        : {
            state: "ready",
            branch: { schoolId: "school" },
            effectiveCapabilities: state.allowed ? ["finance.reports.view"] : [],
            compatibility: { permissionManaged: true },
          },
  }),
}));
vi.mock("convex/react", () => ({ useMutation: () => state.mutate, useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  if (args === "skip") return undefined;
  const name = getFunctionName(ref);
  if (name.endsWith("hasViewerCapability")) return state.allowed;
  if (name.includes("usageEntitlements")) return {
    cycle: state.activeCycle ? { _id: "cycle", code: "November", version: 1, startAt: 1, endAt: 2, warningPercent: 70, criticalPercent: 80, hardStopPercent: 90, maxFileSizeBytes: 800, maxPagesPerOperation: 12 } : null,
    meters: state.activeCycle ? [{ meterType: "ocr_pages", baseUnits: 120, graceUnits: 0, topUpUnits: 0, exceptionUnits: 0, poolUnits: 0, availableUnits: 100 }] : [],
    requests: [], groupPools: [], canAllocatePool: false,
  };
  if (name.endsWith("listUsageEvents")) return [];
  if (name.endsWith("getUsageStatus")) return state.populated ? [{ meterType: "storage_bytes", consumedUnits: 90, reservedUnits: 0, availableUnits: 10, allocatedUnits: 100, utilizationPercent: 90, isCritical90: true, isHardStopped: false, isWarning75: false, resetCadence: "termly", lastResetAt: 1, activeStorageBytes: 60, trashStorageBytes: 30, tempStorageBytes: null }] : [];
  return undefined;
} }));
const originalDialogShowModal = HTMLDialogElement.prototype.showModal;
const originalDialogClose = HTMLDialogElement.prototype.close;
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterAll(() => {
  HTMLDialogElement.prototype.showModal = originalDialogShowModal;
  HTMLDialogElement.prototype.close = originalDialogClose;
});
afterEach(() => { cleanup(); state.allowed = true; state.populated = false; state.activeCycle = false; state.mutate.mockReset(); });
it("has denied/loading/no-entitlement states and never invents purchase or prices", () => {
  state.allowed = undefined;
  render(<Usage />);
  expect(screen.getByRole("status").textContent).toContain("Loading");
  cleanup(); state.allowed = false;
  render(<Usage />);
  expect(screen.getByRole("alert").textContent).toContain("denied");
  cleanup(); state.allowed = true;
  render(<Usage />);
  expect(screen.getByText(/No current allowance cycle/)).toBeTruthy();
  expect(screen.getByText(/Customer monetary usage charges: unavailable/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Buy top-up/ }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: /Request exception/ })).toBeNull();
});
it("shows urgent allowance and separate unknown storage bucket without freeing trash", () => {
  state.populated = true; render(<Usage />);
  expect(screen.getByRole("alert").textContent).toContain("Urgent");
  expect(screen.getByRole("progressbar", { name: "Storage bytes used and held" })).toHaveValue(90);
  expect(screen.getByText(/90 bytes used.*10 bytes available/)).toBeVisible();
  expect(screen.getByText(/Storage bytes:/).textContent).toContain("temporary: not recorded");
  expect(screen.getByText(/Storage bytes:/).textContent).toContain("Trash still counts toward storage");
});

it("uses readable units and sends the existing meter code for an exception request", async () => {
  state.activeCycle = true;
  state.mutate.mockResolvedValue(undefined);
  render(<Usage />);
  expect(screen.getByText(/800 bytes per file and 12 pages per operation/)).toBeVisible();
  expect(screen.getByText(/100 pages available/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Request exception" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Request an exception" }));
  expect(screen.getByRole("option", { name: "OCR pages" })).toHaveValue("ocr_pages");
  fireEvent.change(screen.getByLabelText("Requested units"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Extra intake documents" } });
  fireEvent.change(screen.getByLabelText("Type REQUEST"), { target: { value: "REQUEST" } });
  fireEvent.click(screen.getByRole("button", { name: "Request exception" }));
  await waitFor(() => expect(state.mutate).toHaveBeenCalledWith({ schoolId: "school", cycleId: "cycle", requestKey: expect.any(String), meterType: "ocr_pages", units: 10, reason: "Extra intake documents", confirmation: "REQUEST" }));
  expect(await screen.findByText("Exception requested. No allowance was granted.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the exception dialog open with the server error when the request fails", async () => {
  state.activeCycle = true;
  state.mutate.mockRejectedValue(new Error("Cycle closed"));
  render(<Usage />);
  fireEvent.click(screen.getByRole("button", { name: "Request an exception" }));
  fireEvent.change(screen.getByLabelText("Requested units"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Extra intake documents" } });
  fireEvent.change(screen.getByLabelText("Type REQUEST"), { target: { value: "REQUEST" } });
  fireEvent.click(screen.getByRole("button", { name: "Request exception" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cycle closed");
  expect(screen.getByLabelText("Requested units")).toHaveValue(10);
  expect(screen.queryByText(/Exception requested/)).toBeNull();
});

it("clears a prior confirmation message when reopening the exception dialog", async () => {
  state.activeCycle = true;
  state.mutate.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Cycle closed"));
  render(<Usage />);
  fireEvent.click(screen.getByRole("button", { name: "Request an exception" }));
  fireEvent.change(screen.getByLabelText("Requested units"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "First request" } });
  fireEvent.change(screen.getByLabelText("Type REQUEST"), { target: { value: "REQUEST" } });
  fireEvent.click(screen.getByRole("button", { name: "Request exception" }));
  expect(await screen.findByText("Exception requested. No allowance was granted.")).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Request an exception" }));
  expect(screen.queryByText("Exception requested. No allowance was granted.")).toBeNull();
  fireEvent.change(screen.getByLabelText("Requested units"), { target: { value: "8" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Second request" } });
  fireEvent.change(screen.getByLabelText("Type REQUEST"), { target: { value: "REQUEST" } });
  fireEvent.click(screen.getByRole("button", { name: "Request exception" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cycle closed");
  expect(screen.queryByText("Exception requested. No allowance was granted.")).toBeNull();
});
