import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  describe.each([null, "revoked"])("viewer denial with saved selection %s", (selection) => {
    it.each([
      ["forbidden", "This account has been archived and can no longer access Melo."],
      ["reconciliation_required", "Identity or branch mapping requires review"],
    ])("settles to %s without subscribing to branches", async (state, message) => {
      if (selection) localStorage.setItem("melo:selected-school:teacher-account", selection);
      mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
        if (args === "skip") return undefined;
        if (getFunctionName(reference) === "functions/auth:getViewerAccess") return { state, message };
        throw new Error("Identity requires review");
      });

      render(<AuthProvider><Probe /></AuthProvider>);

      await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
      expect(screen.getByTestId("has-session")).toHaveTextContent("true");
      expect(screen.getByTestId("selection")).toHaveTextContent(selection ?? "default");
      expect(screen.getByTestId("access")).toHaveTextContent(state);
      expect(screen.getByTestId("access-message")).toHaveTextContent(message);
      const branchCalls = mocks.query.mock.calls.filter(([reference]) =>
        getFunctionName(reference) === "functions/academic/groups:listUserBranches");
      expect(branchCalls.length).toBeGreaterThan(0);
      expect(branchCalls.every(([, args]) => args === "skip")).toBe(true);
    });
  });

  it("skips Convex queries before sign-out starts and until the session refresh finishes", async () => {
    const signOut = Promise.withResolvers<{ data: { success: boolean } }>();
    const refresh = Promise.withResolvers<void>();
    let queryArgsAtSignOut: unknown[] = [];
    mocks.signOut.mockImplementation(() => {
      queryArgsAtSignOut = mocks.query.mock.calls.map(([, args]) => args);
      return signOut.promise;
    });
    mocks.refetch.mockReturnValue(refresh.promise);
    const view = render(<AuthProvider><Probe /></AuthProvider>);
    expect(screen.getByTestId("access")).toHaveTextContent("default");
    mocks.query.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(queryArgsAtSignOut.length).toBeGreaterThan(0);
    expect(queryArgsAtSignOut.every((args) => args === "skip")).toBe(true);
    expect(screen.getByTestId("is-loading")).toHaveTextContent("true");

    await act(async () => signOut.resolve({ data: { success: true } }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("is-loading")).toHaveTextContent("true");
    expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);

    mocks.hasSession = false;
    view.rerender(<AuthProvider><Probe /></AuthProvider>);
    await act(async () => refresh.resolve());
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
    expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);
  });

  it.each(["rejects", "returns an error"])("resumes workspace queries when sign-out %s", async (failure) => {
    const signOut = Promise.withResolvers<{ error: { message: string } }>();
    mocks.signOut.mockReturnValue(signOut.promise);
    render(<AuthProvider><Probe /></AuthProvider>);
    expect(screen.getByTestId("access")).toHaveTextContent("default");
    mocks.query.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByTestId("is-loading")).toHaveTextContent("true");
    expect(mocks.query.mock.calls.every(([, args]) => args === "skip")).toBe(true);
    mocks.query.mockClear();

    await act(async () => {
      if (failure === "rejects") signOut.reject(new Error("Failed"));
      else signOut.resolve({ error: { message: "Failed" } });
    });
    expect(screen.getByTestId("access")).toHaveTextContent("default");
    expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("true");
    expect(mocks.refetch).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls.some(([, args]) => args !== "skip")).toBe(true);
  });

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

  it("stops loading without opening a session when Convex authentication fails", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    for (const [, args] of mocks.query.mock.calls) expect(args).toBe("skip");
  });
});
