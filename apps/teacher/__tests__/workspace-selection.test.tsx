import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { AuthProvider, useAuth } from "../lib/AuthProvider";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";

const mocks = vi.hoisted(() => ({
  storedName: "Stored school name",
  query: vi.fn(),
  convexAuth: vi.fn(() => ({ isLoading: false, isAuthenticated: true })),
}));
vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mocks.query(...args),
  useConvexAuth: () => mocks.convexAuth(),
}));
vi.mock("@/lib/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "teacher-account", email: "teacher@example.test", name: "Teacher" }, session: { id: "session", userId: "teacher-account", expiresAt: new Date("2030-01-01") } }, isPending: false, error: null }),
    signIn: { email: vi.fn() }, signOut: vi.fn(),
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
  return <div><p data-testid="selection">{auth.selectedSchoolId ?? "default"}</p><p data-testid="access">{auth.workspaceAccess?.state === "ready" ? auth.workspaceAccess.branch.schoolId : auth.workspaceAccess?.state ?? "loading"}</p><p data-testid="is-loading">{String(auth.isLoading)}</p><p data-testid="is-authenticated">{String(auth.isAuthenticated)}</p><p data-testid="has-session">{String(Boolean(auth.session))}</p><p data-testid="stored-name">{auth.session?.user.name}</p><button onClick={() => auth.selectSchool("default")}>Default</button></div>;
}

beforeEach(() => {
  localStorage.clear();
  mocks.query.mockReset();
  mocks.storedName = "Stored school name";
  mocks.convexAuth.mockReset();
  mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
  mocks.query.mockImplementation((reference: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
    if (name.includes("listUserBranches")) return branches;
    if (name.includes("getViewerContext")) return { name: mocks.storedName };
    return ready((args as { schoolId?: string }).schoolId ?? "default");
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
  it("hydrates and revalidates a persisted branch, then clears only this account selection", async () => {
    localStorage.setItem("melo:selected-school:teacher-account", "branch-two");
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("branch-two"));
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "branch-two" });
    fireEvent.click(screen.getByRole("button", { name: "Default" }));
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));
    expect(localStorage.getItem("melo:selected-school:teacher-account")).toBeNull();
  });

  it("fails closed for a stale persisted selection and removes it only for the next session", async () => {
    localStorage.setItem("melo:selected-school:teacher-account", "revoked");
    localStorage.setItem("melo:selected-school:another-account", "another-branch");
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required"));
    expect(screen.getByTestId("selection")).toHaveTextContent("revoked");
    expect(localStorage.getItem("melo:selected-school:teacher-account")).toBeNull();
    expect(localStorage.getItem("melo:selected-school:another-account")).toBe("another-branch");
  });

  it("auto-clears a persisted selection when that branch becomes the default school after a permanent move", async () => {
    localStorage.setItem("melo:selected-school:teacher-account", "branch-two");
    let defaultSchoolId = "default";
    mocks.query.mockImplementation((reference: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
      if (name.includes("listUserBranches")) {
        return defaultSchoolId === "branch-two" ? [branches[1]] : branches;
      }
      if (name.includes("getViewerContext")) return { name: mocks.storedName };
      const schoolId = (args as { schoolId?: string }).schoolId ?? defaultSchoolId;
      return {
        ...ready(schoolId),
        compatibility: { ...ready(schoolId).compatibility, legacyDefaultSchoolId: defaultSchoolId },
      };
    });

    const view = render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("branch-two"));
    expect(screen.getByTestId("access")).toHaveTextContent("branch-two");

    defaultSchoolId = "branch-two";
    view.rerender(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("default"));
    expect(screen.getByTestId("access")).toHaveTextContent("branch-two");
    expect(localStorage.getItem("melo:selected-school:teacher-account")).toBeNull();
  });
});

describe("teacher authentication synchronization", () => {
  it("skips workspace queries while Convex authentication is loading", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("true"));
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    for (const [, args] of mocks.query.mock.calls) expect(args).toBe("skip");
  });

  it("stops loading without opening a session when Convex authentication fails", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    for (const [, args] of mocks.query.mock.calls) expect(args).toBe("skip");
  });
});
