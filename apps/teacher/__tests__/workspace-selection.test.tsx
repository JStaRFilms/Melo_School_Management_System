import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { AuthProvider, useAuth } from "../lib/AuthProvider";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";

const mocks = vi.hoisted(() => ({
  storedName: "Stored school name",
  query: vi.fn(),
  signOut: vi.fn(),
  refetch: vi.fn(),
  hasSession: true,
  convexAuth: vi.fn(() => ({ isLoading: false, isAuthenticated: true })),
}));
vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mocks.query(...args),
  useConvexAuth: () => mocks.convexAuth(),
}));
vi.mock("@/lib/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: mocks.hasSession ? { user: { id: "teacher-account", email: "teacher@example.test", name: "Teacher" }, session: { id: "session", userId: "teacher-account", expiresAt: new Date("2030-01-01") } } : null, isPending: false, error: null, refetch: mocks.refetch }),
    signIn: { email: vi.fn() }, signOut: mocks.signOut,
  },
}));

const ready = (schoolId: string): Extract<WorkspaceAccessSummary, { state: "ready" }> => ({
  state: "ready", branch: { schoolId, name: schoolId === "default" ? "Default" : "Branch Two", slug: schoolId, status: "active" },
  membership: { membershipId: `membership-${schoolId}`, personId: "person", displayTitle: "Teacher", isProprietor: false },
  displayTitle: "Teacher", effectiveCapabilities: ["academic.assessments.enter"],
  compatibility: { mode: "canonical", permissionManaged: true, legacyUserId: `teacher-${schoolId}`, legacyRole: "teacher", legacyIsSchoolAdmin: false, adminParity: "not_applicable", legacyDefaultSchoolId: "default" },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: `teacher-${schoolId}` },
});
const branches = [
  { schoolId: "default", name: "Default", slug: "default", status: "active" as const, isHeadquarters: true },
  { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active" as const, isHeadquarters: false },
];
function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="selection">{auth.selectedSchoolId ?? "default"}</p>
      <p data-testid="access">{auth.workspaceAccess?.state === "ready" ? auth.workspaceAccess.branch.schoolId : auth.workspaceAccess?.state ?? "loading"}</p>
      <p data-testid="is-loading">{String(auth.isLoading)}</p>
      <p data-testid="is-authenticated">{String(auth.isAuthenticated)}</p>
      <p data-testid="has-session">{String(Boolean(auth.session))}</p>
      <p data-testid="stored-name">{auth.session?.user.name}</p>
      <p data-testid="access-message">{auth.workspaceAccess && "message" in auth.workspaceAccess ? auth.workspaceAccess.message : null}</p>
      <button onClick={() => auth.selectSchool("default")}>Default</button>
      <button onClick={() => void auth.signOut()}>Sign out</button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  mocks.query.mockReset();
  mocks.signOut.mockReset();
  mocks.refetch.mockReset();
  mocks.hasSession = true;
  mocks.storedName = "Stored school name";
  mocks.convexAuth.mockReset();
  mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
  mocks.query.mockImplementation((reference: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
    if (name.includes("listUserBranches")) return branches;
    return { ...ready((args as { schoolId?: string }).schoolId ?? "default"), viewerName: mocks.storedName };
  });
});

it("refreshes displayed names from the authorized school identity without changing the auth-session name", async () => {
  const view = render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId("stored-name")).toHaveTextContent("Stored school name"));
  mocks.storedName = "Edited school name";
  view.rerender(<AuthProvider><Probe /></AuthProvider>);
  expect(screen.getByTestId("stored-name")).toHaveTextContent("Edited school name");
});

describe("teacher account-scoped branch selection", () => {

  it("fails closed for a stale persisted selection and removes it only for the next session", async () => {
    localStorage.setItem("melo:selected-school:teacher-account", "revoked");
    localStorage.setItem("melo:selected-school:another-account", "another-branch");
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required"));
    expect(screen.getByTestId("selection")).toHaveTextContent("revoked");
    expect(localStorage.getItem("melo:selected-school:teacher-account")).toBeNull();
    expect(localStorage.getItem("melo:selected-school:another-account")).toBe("another-branch");
  });

});

describe("teacher authentication synchronization", () => {

  it("keeps the default workspace usable and fails closed on a saved selection when listUserBranches throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
        if (args === "skip") return undefined;
        const name = getFunctionName(reference);
        if (name === "functions/academic/groups:listUserBranches") throw new Error("Your account has been archived");
        if (name === "functions/auth:getViewerContext") return { name: mocks.storedName };
        return ready((args as { schoolId?: string }).schoolId ?? "default");
      });

      const defaultView = render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
      expect(screen.getByTestId("access")).toHaveTextContent("default");
      defaultView.unmount();

      localStorage.setItem("melo:selected-school:teacher-account", "branch-two");
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required"));
      expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
      expect(localStorage.getItem("melo:selected-school:teacher-account")).toBeNull();
    } finally {
      consoleError.mockRestore();
    }
  });

});
