import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import SignInPage from "../app/sign-in/page";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), signIn: vi.fn(), query: vi.fn() }));
let callbackUrl: string;
let loading: boolean;
let access: WorkspaceAccessSummary | undefined;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams({ callbackUrl }),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({ isAuthenticated: Boolean(access), isLoading: loading, workspaceAccess: access, signIn: mocks.signIn }),
}));
vi.mock("convex/react", () => ({ useQuery: (...args: unknown[]) => mocks.query(...args) }));

const admin: WorkspaceAccessSummary = {
  state: "ready",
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
  mocks.signIn.mockResolvedValue({ success: true });
  mocks.query.mockImplementation((_query: unknown, args: unknown) => args === "skip" ? undefined : {
    schoolId: "school", status: "active", features: { admissions: true },
  });
});

it.each([
  ["/admin/admissions/application-1?tab=documents", "/admin/admissions/application-1?tab=documents"],
  ["https://example.test/unrelated", "/admin/dashboard"],
])("resolves %s only after the server-derived workspace access arrives", async (callback, expected) => {
  callbackUrl = callback;
  const view = render(<SignInPage />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
  await waitFor(() => expect(mocks.signIn).toHaveBeenCalledOnce());
  loading = true;
  view.rerender(<SignInPage />);
  expect(mocks.replace).not.toHaveBeenCalled();

  access = admin;
  loading = false;
  view.rerender(<SignInPage />);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(expected));
});
