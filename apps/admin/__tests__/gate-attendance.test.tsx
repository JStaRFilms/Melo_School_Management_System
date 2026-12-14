import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import GatePage from "../app/gate/page";
import { gateStore, purgeGateStorage, type GateEvent, type GateStudent } from "../lib/gate-store";

const mocks = vi.hoisted(() => ({ connection: true, expiry: undefined as number | undefined, reveal: vi.fn(), mutation: vi.fn(), query: vi.fn(), branding: vi.fn() }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({
  isAuthenticated: true, isLoading: false, authSessionId: "session", workspaceAccess: access, signOut: vi.fn(),
}) }));
vi.mock("convex/react", () => {
  const client = { mutation: mocks.mutation, query: mocks.query };
  return {
    useAction: () => mocks.reveal, useConvex: () => client,
    useConvexConnectionState: () => ({ isWebSocketConnected: mocks.connection }),
    useQueries: (requests: { expiry?: unknown }) => requests.expiry ? { expiry: mocks.expiry } : {},
    useQuery: (_ref: unknown, args: unknown) => args === "skip" ? undefined : mocks.branding(args),
  };
});

const scope = { schoolId: "school", branchId: "school", sessionId: "session", deviceId: "device" };
const guard: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready", authSessionId: "session",
  branch: { schoolId: "school", name: "Maple Campus", slug: "maple", status: "active" },
  membership: { membershipId: "membership", personId: "guard", displayTitle: "Security", isProprietor: false },
  displayTitle: "Security", effectiveCapabilities: ["gate.scan", "gate.reveal_contact"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyRole: "staff", legacyIsSchoolAdmin: false,
    adminParity: "review_required", legacyDefaultSchoolId: "school", legacyUserId: "guard-user" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};
let access = guard;
const naya: GateStudent = {
  studentId: "student" as GateStudent["studentId"], firstName: "Naya", className: "Primary 4", photoUrl: null,
  entryStatus: "hold", lastNameRedacted: true, hasEmergencyContact: true, leaseExpiresAt: 0,
};

beforeEach(async () => {
  await purgeGateStorage();
  localStorage.setItem("melo:gate-device", scope.deviceId);
  vi.clearAllMocks();
  access = guard;
  mocks.connection = true;
  mocks.expiry = undefined;
  mocks.branding.mockReturnValue({ schoolId: "school", status: "active", name: "Juniper Steps", features: { gateAttendance: true } });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function seed(expiresAt = Date.now() + 23 * 3600_000) {
  const store = gateStore(scope);
  const students = [
    { ...naya, leaseExpiresAt: expiresAt },
    { ...naya, studentId: "other" as GateStudent["studentId"], firstName: "Lami", entryStatus: "cleared" as const, leaseExpiresAt: expiresAt },
  ];
  await store.open();
  await store.saveRoster({ students, expiresAt });
  mocks.query.mockResolvedValue({ page: students, isDone: true, continueCursor: "" });
  return store;
}

it("uses only first name, photo or initials, class and protected clearance badges without admin chrome", async () => {
  await seed();
  const { container } = render(<GatePage />);
  const nayaRow = await screen.findByRole("button", { name: /Naya.*Primary 4.*Hold/ });
  expect(within(nayaRow).getByText("Hold").parentElement).toHaveClass("border-dashed");
  expect(screen.getByText("Cleared").parentElement).toHaveClass("border-solid");
  expect(container).not.toHaveTextContent(/₦|naira|balance|invoice|sponsor/i);
  expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(mocks.reveal).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nay" } });
  expect(screen.queryByText("Lami")).not.toBeInTheDocument();
  await waitFor(() => expect(mocks.query).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByText("Syncing with the school…")).not.toBeInTheDocument());
});

it("reveals only after a password and reason, then immediately hides private details offline", async () => {
  await seed();
  mocks.reveal.mockRejectedValueOnce(new ConvexError("Incorrect password."))
    .mockResolvedValueOnce({ field: "emergencyContact", emergencyContact: { name: "Guardian", phone: "0800 000 0000", email: null } });
  const view = render(<GatePage />);
  fireEvent.click(await screen.findByRole("button", { name: /Naya.*Hold/ }));
  const reveal = screen.getByRole("button", { name: "View emergency contact" });
  expect(reveal).toHaveClass("underline", "text-ui-fg-muted");
  fireEvent.click(reveal);
  const dialog = screen.getByRole("dialog", { name: "Emergency contact" });
  const form = within(dialog);
  expect(form.getByLabelText("Password")).toHaveAttribute("type", "password");
  fireEvent.click(form.getByRole("button", { name: "Show details" }));
  expect(mocks.reveal).not.toHaveBeenCalled();
  async function submit() {
    fireEvent.change(form.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.change(form.getByLabelText("Reason"), { target: { value: "contact_guardian" } });
    fireEvent.click(form.getByRole("button", { name: "Show details" }));
  }
  await submit();
  expect(await form.findByText("Incorrect password.")).toBeInTheDocument();
  expect(form.getByLabelText("Password")).toHaveValue("");
  await submit();
  expect(await form.findByText("Phone: 0800 000 0000")).toBeInTheDocument();
  expect(mocks.reveal).toHaveBeenLastCalledWith({ schoolId: "school", studentId: "student", field: "emergencyContact", reason: "contact_guardian", password: "test-password" });
  mocks.connection = false;
  view.rerender(<GatePage />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByText("Guardian")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /View (last name|emergency contact)/ })).not.toBeInTheDocument();
});

it("does not offer private details to scan-only guards or load a roster for an unmanaged account", async () => {
  await seed();
  access = { ...guard, effectiveCapabilities: ["gate.scan"] };
  const view = render(<GatePage />);
  fireEvent.click(await screen.findByRole("button", { name: /Naya.*Hold/ }));
  expect(screen.getByText("Refer to Accounts for review. Still record the arrival.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Record arrival" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /View (last name|emergency contact)/ })).not.toBeInTheDocument();
  access = { ...access, compatibility: { ...access.compatibility, permissionManaged: false } };
  view.rerender(<GatePage />);
  expect(screen.getByRole("alert")).toHaveTextContent("You don’t have access");
  expect(screen.queryByText("Naya")).not.toBeInTheDocument();
});

it("warns about a short lease and suppresses clearance at the boundary without blocking attendance", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const expiry = Date.now() + 600_000;
  await seed(expiry);
  mocks.connection = false;
  render(<GatePage />);
  expect(await screen.findByText(/saved clearance expires soon/i)).toBeInTheDocument();
  expect(screen.getByText("Hold")).toBeInTheDocument();
  expect(screen.getByText("Cleared")).toBeInTheDocument();
  vi.setSystemTime(expiry);
  fireEvent.focus(window);
  expect(await screen.findByText(/saved clearance has expired/i)).toBeInTheDocument();
  expect(screen.queryByText("Cleared")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Naya.*Clearance unavailable/ }));
  expect(screen.getByRole("button", { name: "Record arrival" })).toBeEnabled();
});

it("invalidates a connected device’s cached clearance when the server withdraws its lease", async () => {
  const store = await seed();
  const view = render(<GatePage />);
  expect(await screen.findByText("Cleared")).toBeInTheDocument();
  mocks.expiry = 0;
  mocks.mutation.mockRejectedValueOnce(new Error("Sync unavailable"));
  view.rerender(<GatePage />);
  expect(await screen.findByText(/saved clearance has expired/i)).toBeInTheDocument();
  expect(screen.queryByText("Cleared")).not.toBeInTheDocument();
  await waitFor(async () => expect((await store.open())?.expiresAt).toBe(0));
  await screen.findByText("Couldn’t sync Gate data. Try again when you’re connected.");
});

it("queues attendance without expired clearance and confirms it only after reconnect replay", async () => {
  const store = await seed(Date.now() - 1);
  mocks.connection = false;
  const view = render(<GatePage />);
  expect(await screen.findByText(/saved clearance has expired/i)).toBeInTheDocument();
  expect(screen.queryByText("Hold")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Departure" }));
  fireEvent.click(screen.getByRole("button", { name: /Naya.*Clearance unavailable/ }));
  fireEvent.click(screen.getByRole("button", { name: "Record departure" }));
  expect(await screen.findByText("Departure saved on this device. Waiting to sync.")).toBeInTheDocument();
  expect(mocks.mutation).not.toHaveBeenCalled();
  const [{ event }] = await store.list();
  expect(event.direction).toBe("out");
  expect(event).not.toHaveProperty("observedEntryStatus");
  mocks.mutation.mockImplementation(async (ref: Parameters<typeof getFunctionName>[0], args: { events?: GateEvent[] }) => {
    if (getFunctionName(ref).endsWith(":syncOfflineGateEvents")) {
      expect(args.events).toEqual([event]);
      return [{ status: "duplicate", clientEventId: event.clientEventId, studentId: event.studentId }];
    }
    return { leaseExpiresAt: Date.now() + 24 * 3600_000 };
  });
  mocks.connection = true;
  view.rerender(<GatePage />);
  expect(await screen.findByText("Departure recorded.")).toBeInTheDocument();
  await waitFor(async () => expect(await store.list()).toEqual([]));
});
