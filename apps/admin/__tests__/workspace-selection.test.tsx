import "fake-indexeddb/auto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { AuthProvider, useAuth } from "../lib/AuthProvider";
import { WarmQueryCacheContext, type WarmQueryCacheController } from "@school/auth";
import { gateStore, purgeGateStorage, type GateEvent } from "../lib/gate-store";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";

const mocks = vi.hoisted(() => ({
  storedName: "Stored school name",
  query: vi.fn(),
  branchQuery: vi.fn(),
  viewerAccessOverride: undefined as WorkspaceAccessSummary | undefined,
  signIn: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  refetch: vi.fn(),
  hasSession: true,
  convexAuth: vi.fn(() => ({ isLoading: false, isAuthenticated: true })),
  isConvexConfigured: vi.fn(() => true),
}));

vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mocks.query(...args),
  useQueries: (queries: { branches?: { query: Parameters<typeof getFunctionName>[0]; args: object } }) => {
    const branch = queries.branches;
    return branch ? { branches: mocks.branchQuery(branch.query, branch.args) } : {};
  },
  useConvexAuth: () => mocks.convexAuth(),
}));
vi.mock("@/convex-runtime", () => ({
  isConvexConfigured: () => mocks.isConvexConfigured(),
}));
vi.mock("@/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: mocks.hasSession ? {
        user: { id: "account-1", email: "owner@example.test", name: "Owner" },
        session: { id: "session", userId: "account-1", expiresAt: new Date("2030-01-01") },
      } : null,
      isPending: false,
      error: null,
      refetch: mocks.refetch,
    }),
    signIn: { email: mocks.signIn },
    getSession: mocks.getSession,
    signOut: mocks.signOut,
  },
}));

const ready = (schoolId: string): Extract<WorkspaceAccessSummary, { state: "ready" }> => ({
  state: "ready",
  branch: { schoolId, name: schoolId === "default" ? "Default" : "Branch Two", slug: schoolId, status: "active" },
  membership: { membershipId: `membership-${schoolId}`, personId: "person", displayTitle: "Proprietor", isProprietor: true },
  displayTitle: "Proprietor",
  effectiveCapabilities: ["staff.permissions.manage"],
  compatibility: {
    mode: "canonical",
    permissionManaged: true,
    legacyUserId: `user-${schoolId}`,
    legacyRole: "admin",
    legacyIsSchoolAdmin: true,
    adminParity: "review_required",
    legacyDefaultSchoolId: "default",
  },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
});

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="selection">{auth.selectedSchoolId ?? "default-selection"}</p>
      <p data-testid="access">
        {auth.workspaceAccess?.state === "ready"
          ? auth.workspaceAccess.branch.schoolId
          : auth.workspaceAccess?.state ?? "loading"}
      </p>
      <p data-testid="branches">{auth.availableBranches?.length ?? 0}</p>
      <p data-testid="is-loading">{String(auth.isLoading)}</p>
      <p data-testid="is-authenticated">{String(auth.isAuthenticated)}</p>
      <p data-testid="has-session">{String(Boolean(auth.session))}</p><p data-testid="stored-name">{auth.session?.user.name}</p>
      <p data-testid="access-message">{auth.workspaceAccess && "message" in auth.workspaceAccess ? auth.workspaceAccess.message : null}</p>
      <button onClick={() => auth.selectSchool("default")}>Default</button>
      <button onClick={() => void auth.signOut()}>Sign out</button>
    </div>
  );
}

const branches = [
  { schoolId: "default", name: "Default", slug: "default", status: "active" as const, isHeadquarters: true },
  { schoolId: "branch-two", name: "Branch Two", slug: "branch-two", status: "active" as const, isHeadquarters: false },
];

beforeEach(async () => {
  await purgeGateStorage();
  localStorage.clear();
  mocks.query.mockReset();
  mocks.viewerAccessOverride = undefined;
  mocks.signOut.mockReset();
  mocks.refetch.mockReset();
  mocks.hasSession = true;
  mocks.storedName = "Stored school name";
  mocks.convexAuth.mockReset();
  mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
  mocks.isConvexConfigured.mockReset();
  mocks.isConvexConfigured.mockReturnValue(true);
  mocks.query.mockImplementation((reference: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const functionName = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
    if (functionName.includes("getViewerContext")) return { name: mocks.storedName };
    if (functionName.includes("listUserBranches")) return branches;
    if (mocks.viewerAccessOverride) return mocks.viewerAccessOverride;
    const schoolId = (args as { schoolId?: string }).schoolId ?? "default";
    return { ...ready(schoolId), viewerName: mocks.storedName };
  });
});

it("binds successful sign-in to the session created by those credentials", async () => {
  const result = vi.fn();
  function SignInProbe() {
    const { signIn } = useAuth();
    return <button onClick={async () => result(await signIn("owner@example.test", "test-password"))}>Sign in</button>;
  }

  mocks.signIn.mockResolvedValue({ data: { token: "new-token" } });
  mocks.getSession.mockResolvedValueOnce({ data: { session: { id: "old-session", token: "old-token" } } });
  mocks.getSession.mockResolvedValueOnce({ data: { session: { id: "new-session", token: "new-token" } } });
  render(<AuthProvider><SignInProbe /></AuthProvider>);

  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(result).toHaveBeenNthCalledWith(1, { success: false, error: expect.any(String) }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(result).toHaveBeenNthCalledWith(2, { success: true, sessionId: "new-session" }));
});

it("refreshes displayed names from the authorized school identity without changing the auth-session name", async () => {
  const view = render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId("stored-name")).toHaveTextContent("Stored school name"));
  mocks.storedName = "Edited school name";
  view.rerender(<AuthProvider><Probe /></AuthProvider>);
  expect(screen.getByTestId("stored-name")).toHaveTextContent("Edited school name");
});

it.each(["sign-out", "branch switch", "revocation"])("purges the Gate cache on %s even outside Gate", async reason => {
  localStorage.setItem("melo:selected-school:account-1", "branch-two");
  const activeAccess = {
    ...ready("branch-two"), authSessionId: "session", effectiveCapabilities: ["gate.scan"],
  };
  mocks.viewerAccessOverride = activeAccess;
  const store = gateStore({ schoolId: "branch-two", branchId: "branch-two", sessionId: "session", deviceId: "gate" });
  await store.open();
  await store.saveRoster({ students: [], expiresAt: 123 });
  await store.enqueue({ studentId: "student" as GateEvent["studentId"], direction: "in", captureMethod: "search", capturedAt: 1, clientEventId: "event" });
  mocks.signOut.mockResolvedValue({ data: { success: true } });
  const view = render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("branch-two"));
  expect(await store.list()).toHaveLength(1);
  if (reason === "sign-out") {
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce());
  } else if (reason === "branch switch") {
    mocks.viewerAccessOverride = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Default" }));
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));
  } else {
    mocks.viewerAccessOverride = { ...activeAccess, effectiveCapabilities: [] };
    view.rerender(<AuthProvider><Probe /></AuthProvider>);
  }
  await waitFor(async () => expect(await store.list()).toEqual([]));
  expect(await store.open()).toBeNull();
});

describe("account-scoped selected school", () => {
  it("hydrates a persisted target, revalidates it against both server contracts, and resets to default without identity mutation", async () => {
    localStorage.setItem("melo:selected-school:account-1", "branch-two");
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("branch-two"));
    expect(screen.getByTestId("selection")).toHaveTextContent("branch-two");
    expect(screen.getByTestId("branches")).toHaveTextContent("2");
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { schoolId: "branch-two" });

    fireEvent.click(screen.getByRole("button", { name: "Default" }));
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));
    expect(localStorage.getItem("melo:selected-school:account-1")).toBeNull();
  });

  it("auto-clears a persisted selection when that branch becomes the default school", async () => {
    localStorage.setItem("melo:selected-school:account-1", "branch-two");
    let defaultSchoolId = "default";
    mocks.query.mockImplementation((reference: unknown, args: unknown) => {
      if (args === "skip") return undefined;
      const functionName = getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
      if (functionName.includes("listUserBranches")) {
        return defaultSchoolId === "branch-two" ? [branches[1]] : branches;
      }
      if (functionName.includes("getViewerContext")) return { name: mocks.storedName };
      const schoolId = (args as { schoolId?: string }).schoolId ?? defaultSchoolId;
      return {
        ...ready(schoolId),
        compatibility: { ...ready(schoolId).compatibility, legacyDefaultSchoolId: defaultSchoolId },
      };
    });

    const view = render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("branch-two"));
    defaultSchoolId = "branch-two";
    view.rerender(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("selection")).toHaveTextContent("default-selection"));
    expect(screen.getByTestId("access")).toHaveTextContent("branch-two");
    expect(localStorage.getItem("melo:selected-school:account-1")).toBeNull();
  });

  it("fails closed and removes an invalid persisted target for the next session", async () => {
    localStorage.setItem("melo:selected-school:account-1", "revoked");
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required"));
    expect(localStorage.getItem("melo:selected-school:account-1")).toBeNull();
    expect(screen.getByTestId("selection")).toHaveTextContent("revoked");
  });
});

describe("authentication synchronization and query gating", () => {
  it("settles an identity mismatch without discovering branches or loading a profile", () => {
    localStorage.setItem("melo:selected-school:account-1", "branch-two");
    mocks.viewerAccessOverride = { state: "reconciliation_required", message: "Identity or branch mapping requires review", authSessionId: "session" };
    render(<AuthProvider><Probe /></AuthProvider>);

    expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required");
    expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
    expect(screen.getByTestId("stored-name")).toBeEmptyDOMElement();
    const branchCalls = mocks.query.mock.calls.filter(([reference]) =>
      getFunctionName(reference as Parameters<typeof getFunctionName>[0]) === "functions/academic/groups:listUserBranches");
    expect(branchCalls.every(([, args]) => args === "skip")).toBe(true);
  });

  it("passes skip to both Convex queries and exposes isLoading true while Convex auth is loading", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("true"));
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    expect(screen.getByTestId("access")).toHaveTextContent("loading");

    const queryCalls = mocks.query.mock.calls;
    expect(queryCalls.length).toBeGreaterThan(0);
    for (const [, args] of queryCalls) {
      expect(args).toBe("skip");
    }
  });

  it("passes skip to both Convex queries, stops loading, and resolves unauthenticated when Convex auth finishes unauthenticated", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("false");
    expect(screen.getByTestId("access")).toHaveTextContent("loading");

    const queryCalls = mocks.query.mock.calls;
    expect(queryCalls.length).toBeGreaterThan(0);
    for (const [, args] of queryCalls) {
      expect(args).toBe("skip");
    }
  });

  it("executes queries after Convex becomes authenticated", async () => {
    mocks.convexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));
    expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
    expect(screen.getByTestId("is-authenticated")).toHaveTextContent("true");
    expect(screen.getByTestId("has-session")).toHaveTextContent("true");
    expect(screen.getByTestId("branches")).toHaveTextContent("2");

    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {});
  });

  describe.each([null, "revoked"])("viewer denial with saved selection %s", (selection) => {
    it.each([
      ["forbidden", "This account has been archived and can no longer access Melo."],
      ["reconciliation_required", "Identity or branch mapping requires review"],
    ])("settles to %s without subscribing to branches", async (state, message) => {
      if (selection) localStorage.setItem("melo:selected-school:account-1", selection);
      mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
        if (args === "skip") return undefined;
        if (getFunctionName(reference) === "functions/auth:getViewerAccess") return { state, message };
        throw new Error("Identity requires review");
      });

      render(<AuthProvider><Probe /></AuthProvider>);

      await waitFor(() => expect(screen.getByTestId("is-loading")).toHaveTextContent("false"));
      expect(screen.getByTestId("has-session")).toHaveTextContent("true");
      expect(screen.getByTestId("selection")).toHaveTextContent(selection ?? "default-selection");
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
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1));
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
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce());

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

      localStorage.setItem("melo:selected-school:account-1", "branch-two");
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("reconciliation_required"));
      expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
      expect(localStorage.getItem("melo:selected-school:account-1")).toBeNull();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("does not call useConvexAuth in unconfigured preview mode outside a provider", () => {
    mocks.isConvexConfigured.mockReturnValue(false);
    render(<AuthProvider><Probe /></AuthProvider>);

    expect(mocks.convexAuth).not.toHaveBeenCalled();
    expect(screen.getByTestId("is-loading")).toHaveTextContent("false");
    expect(screen.getByTestId("has-session")).toHaveTextContent("true");
  });

  it("clears and disables the warm Convex query cache on branch switch and sign-out", async () => {
    const cacheController: WarmQueryCacheController = {
      clear: vi.fn(),
      setEnabled: vi.fn(),
      setScope: vi.fn(),
      dispose: vi.fn(),
      idleSize: 0,
      hits: 0,
      evictions: 0,
    };
    mocks.signOut.mockResolvedValue({ data: { success: true } });

    function BranchCacheProbe() {
      const auth = useAuth();
      return (
        <div>
          <p data-testid="access">
            {auth.workspaceAccess?.state === "ready"
              ? auth.workspaceAccess.branch.schoolId
              : auth.workspaceAccess?.state ?? "loading"}
          </p>
          <button onClick={() => auth.selectSchool("branch-two")}>Select branch</button>
          <button onClick={() => auth.clearSelectedSchool()}>Reset branch</button>
          <button onClick={() => void auth.signOut()}>Sign out</button>
        </div>
      );
    }

    render(
      <WarmQueryCacheContext.Provider value={cacheController}>
        <AuthProvider>
          <BranchCacheProbe />
        </AuthProvider>
      </WarmQueryCacheContext.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));
    expect(cacheController.setEnabled).toHaveBeenCalledWith(true);
    expect(cacheController.setScope).toHaveBeenCalledWith("account-1:session:default");

    fireEvent.click(screen.getByRole("button", { name: "Select branch" }));
    expect(cacheController.clear).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("branch-two"));
    expect(cacheController.setScope).toHaveBeenCalledWith("account-1:session:branch-two");

    fireEvent.click(screen.getByRole("button", { name: "Reset branch" }));
    expect(cacheController.clear).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByTestId("access")).toHaveTextContent("default"));

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(cacheController.setEnabled).toHaveBeenCalledWith(false);
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledOnce());
  });
});
