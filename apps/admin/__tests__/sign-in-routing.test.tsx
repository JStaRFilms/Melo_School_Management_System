import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import SignInPage from "../app/sign-in/page";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(), signIn: vi.fn(), query: vi.fn(), clearSelectedSchool: vi.fn(), toast: vi.fn(),
}));
let callbackUrl: string;
let loading: boolean;
let access: WorkspaceAccessSummary | undefined;
let authSessionId: string | undefined;
let selectedSchoolId: string | null;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams({ callbackUrl }),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    isAuthenticated: Boolean(access), isLoading: loading, workspaceAccess: access, signIn: mocks.signIn,
    authSessionId, selectedSchoolId, clearSelectedSchool: mocks.clearSelectedSchool,
  }),
}));
vi.mock("convex/react", () => ({ useQuery: (...args: unknown[]) => mocks.query(...args) }));
vi.mock("@school/shared/toast", () => ({ appToast: { error: mocks.toast } }));

const admin: WorkspaceAccessSummary = {
  state: "ready",
  authSessionId: "new-session",
  branch: { schoolId: "school", name: "School", slug: "school", status: "active" },
  membership: null,
  displayTitle: null,
  effectiveCapabilities: ["settings.general.view", "enrollment.applications.view_basic"],
  compatibility: { mode: "legacy_default", permissionManaged: false, legacyUserId: "staff", legacyRole: "admin", legacyIsSchoolAdmin: true, adminParity: "review_required", legacyDefaultSchoolId: "school" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  loading = false;
  access = undefined;
  authSessionId = undefined;
  selectedSchoolId = null;
  mocks.signIn.mockResolvedValue({ success: true, sessionId: admin.authSessionId });
  mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
    schoolId: "school", status: "active", features: { admissions: true },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

async function submitSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
  await waitFor(() => expect(mocks.signIn).toHaveBeenCalledOnce());
}

it.each([
  ["/admin/admissions/application-1?tab=documents", "/admin/admissions/application-1?tab=documents"],
  ["https://example.test/unrelated", "/admin/dashboard"],
])("resolves %s only with access for the newly created session", async (callback, expected) => {
  callbackUrl = callback;
  authSessionId = "old-session";
  access = { ...admin, authSessionId };
  const view = render(<SignInPage />);
  await submitSignIn();
  expect(mocks.replace).not.toHaveBeenCalled();

  authSessionId = admin.authSessionId;
  loading = true;
  view.rerender(<SignInPage />);
  expect(mocks.replace).not.toHaveBeenCalled();

  access = admin;
  loading = false;
  view.rerender(<SignInPage />);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(expected));
});

it("offers the default branch and retries the same callback after selection is cleared", async () => {
  callbackUrl = "/admin/dashboard";
  selectedSchoolId = "saved-branch";
  authSessionId = admin.authSessionId;
  access = { state: "reconciliation_required", authSessionId, message: "Branch needs review" };

  const view = render(<SignInPage />);
  await submitSignIn();
  fireEvent.click(await screen.findByRole("button", { name: "Return to default branch" }));
  expect(mocks.clearSelectedSchool).toHaveBeenCalledOnce();
  expect(mocks.replace).not.toHaveBeenCalled();
  selectedSchoolId = null;
  access = admin;
  view.rerender(<SignInPage />);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(callbackUrl));
});

it("does not give up when Better Auth updates before Convex starts loading", async () => {
  callbackUrl = "/admin/admissions/application-1";
  authSessionId = admin.authSessionId;
  const view = render(<SignInPage />);
  await submitSignIn();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();

  loading = true;
  view.rerender(<SignInPage />);
  access = admin;
  loading = false;
  view.rerender(<SignInPage />);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(callbackUrl));
});

it("offers a retry if Convex cannot verify the new session before the deadline", async () => {
  callbackUrl = "/admin/dashboard";
  authSessionId = admin.authSessionId;
  vi.useFakeTimers();
  render(<SignInPage />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign In" })));
  expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
  expect(mocks.toast).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(15_000));
  expect(mocks.toast).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled();
  expect(mocks.replace).not.toHaveBeenCalled();
});

it.each(["/admin/dashboard", "/billing/invoices", "/gate"])("routes a gate-only account to Gate even with callback %s", async callback => {
  callbackUrl = callback;
  const gateAccess: WorkspaceAccessSummary = {
    ...admin,
    membership: { membershipId: "m-gate", personId: "p-gate", displayTitle: "Security", isProprietor: false },
    effectiveCapabilities: ["gate.scan"],
    compatibility: { ...admin.compatibility, mode: "canonical", permissionManaged: true, legacyRole: "staff", legacyIsSchoolAdmin: false },
  };
  mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
    schoolId: "school", status: "active", features: { gateAttendance: true },
  });
  authSessionId = admin.authSessionId;
  access = gateAccess;
  render(<SignInPage />);
  await submitSignIn();
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/gate"));
});

it.each([[true, "/gate"], [false, "/admin/dashboard"]])("honors a dual user's Gate callback only when the module is enabled (%s)", async (gateAttendance, expected) => {
  callbackUrl = "/gate";
  const dualAccess: WorkspaceAccessSummary = {
    ...admin,
    membership: { membershipId: "m-dual", personId: "p-dual", displayTitle: "Principal", isProprietor: false },
    effectiveCapabilities: [...admin.effectiveCapabilities, "gate.scan"],
    compatibility: { ...admin.compatibility, mode: "canonical", permissionManaged: true },
  };
  authSessionId = admin.authSessionId;
  access = dualAccess;
  mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
    schoolId: "school", status: "active", features: { gateAttendance },
  });
  render(<SignInPage />);
  await submitSignIn();
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(expected));
});
