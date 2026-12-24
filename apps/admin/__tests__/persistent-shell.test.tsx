import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import {
  PersistentAdminShell,
  isAdminWorkspaceFullBleedRoute,
  isAdminWorkspaceShellRoute,
} from "../lib/PersistentAdminShell";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queries: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  signOut: vi.fn(),
  departure: vi.fn(),
}));

let path = "/admin/dashboard";

const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready",
  branch: { schoolId: "default", name: "Default School", slug: "default", status: "active" },
  membership: { membershipId: "member", personId: "person", displayTitle: null, isProprietor: false },
  displayTitle: null,
  effectiveCapabilities: [
    "settings.general.view",
    "settings.general.edit",
    "settings.branding.manage",
    "finance.reports.view",
    "finance.settlements.view",
    "enrollment.intakes.manage",
    "academic.report_cards.preview",
    "system.migration.execute",
  ],
  compatibility: {
    mode: "canonical",
    permissionManaged: true,
    legacyUserId: "legacy-user",
    legacyRole: "admin",
    legacyIsSchoolAdmin: true,
    adminParity: "review_required",
    legacyDefaultSchoolId: "default",
  },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: null },
};

vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mocks.query(...args),
  useQueries: (...args: unknown[]) => mocks.queries(...args),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/auth-client", () => ({ authClient: { changePassword: vi.fn() } }));
vi.mock("@school/shared/drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@school/shared/drafts")>()),
  useDepartureGuard: () => ({ requestDeparture: mocks.departure }),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    session: { user: { id: "account", name: "Test Admin", role: "admin" } },
    workspaceAccess: ready,
    availableBranches: undefined,
    selectedSchoolId: null,
    selectSchool: vi.fn(),
    clearSelectedSchool: vi.fn(),
    isLoading: false,
    isAuthenticated: true,
    signOut: mocks.signOut,
  }),
}));
vi.mock("@school/shared", async () => ({
  ...(await import("../../../packages/shared/src/workspace-navigation")),
  ...(await import("../../../packages/shared/src/workspace-route-access")),
  ...(await import("../../../packages/shared/src/workspace-route-registry")),
  ...(await import("../../../packages/shared/src/workspace-access")),
  ...(await import("../../../packages/shared/src/components/AuthoritativeForbiddenView")),
  ...(await import("../../../packages/shared/src/components/BranchSwitcher")),
  ...(await import("../../../packages/shared/src/components/WorkspaceNavbar")),
  ...(await import("../../../packages/shared/src/components/MeloLoader")),
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.clearAllMocks();
  localStorage.clear();
  path = "/admin/dashboard";
  mocks.departure.mockResolvedValue(true);
  mocks.queries.mockReturnValue({});
  mocks.query.mockImplementation((_query: unknown, args: unknown) =>
    args === "skip"
      ? undefined
      : {
          schoolId: "default",
          name: "Default School",
          status: "active",
          features: { billing: true, collectionsV2: true },
        },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PersistentAdminShell", () => {
  it("keeps the sidebar, header, and main shell mounted across admin route prefixes", async () => {
    path = "/billing";
    const view = render(
      <PersistentAdminShell>
        <p>Billing &amp; Invoices</p>
      </PersistentAdminShell>,
    );

    const initialHeader = screen.getByRole("banner");
    const initialNav = screen.getByRole("navigation", { name: "Primary workspace navigation" });
    const initialMain = screen.getByRole("main");
    const initialCollapseButton = screen.getByRole("button", { name: "Collapse sidebar" });

    // Collapse sidebar and open Finance dialog to verify state persistence + clean dialog dismissal.
    fireEvent.click(initialCollapseButton);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBe(initialCollapseButton);
    fireEvent.click(within(initialNav).getByRole("button", { name: "Finance" }));
    expect(screen.getByRole("dialog", { name: "Finance" })).toBeInTheDocument();

    // Simulate scrolled content before route transition.
    initialMain.scrollTop = 420;

    const routes: Array<[string, ReactNode, boolean]> = [
      ["/billing/collections", <p key="collections">Collections</p>, true],
      ["/billing/settlements", <p key="settlements">Settlements</p>, true],
      ["/academic/students", <p key="students">Students</p>, true],
      ["/assessments/report-cards", <p key="reports">Report Cards</p>, true],
      ["/students/import", <p key="import">Import Students</p>, true],
      ["/operations/agent-control", <p key="agent-control">Agent Control</p>, false],
      ["/admin/settings", <p key="settings">Settings</p>, false],
      ["/admin/dashboard", <p key="dashboard">Dashboard</p>, false],
    ];

    for (const [nextPath, pageNode, expectFullBleed] of routes) {
      path = nextPath;
      view.rerender(<PersistentAdminShell>{pageNode}</PersistentAdminShell>);

      // Outer shell DOM nodes must be the exact same instances (zero remount / zero navbar blink).
      expect(screen.getByRole("banner")).toBe(initialHeader);
      expect(screen.getByRole("navigation", { name: "Primary workspace navigation" })).toBe(initialNav);
      expect(screen.getByRole("main")).toBe(initialMain);
      expect(screen.getByRole("button", { name: "Expand sidebar" })).toBe(initialCollapseButton);

      // Any open directory dialog closes cleanly on navigation without remounting the frame.
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      // Scroll resets cleanly on route change without unmounting <main>.
      await waitFor(() => expect(initialMain.scrollTop).toBe(0));
      initialMain.scrollTop = 250;

      // Full-bleed wrapper class updates smoothly in place.
      expect(isAdminWorkspaceFullBleedRoute(nextPath)).toBe(expectFullBleed);
    }

    // Returning to the original pathname must NOT reopen the dialog that was dismissed on navigation.
    path = "/billing";
    view.rerender(
      <PersistentAdminShell>
        <p>Billing again</p>
      </PersistentAdminShell>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("finds Agent Control from Operations and page search", () => {
    path = "/operations/agent-control";
    render(<PersistentAdminShell><p>Agent Control workspace</p></PersistentAdminShell>);
    const nav = screen.getByRole("navigation", { name: "Primary workspace navigation" });
    fireEvent.click(within(nav).getByRole("button", { name: "Operations" }));
    expect(within(screen.getByRole("dialog", { name: "Operations" })).getByRole("link", { name: /Agent Control/ })).toHaveAttribute("href", path);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Search pages and records" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a page or record" }), { target: { value: "MCP" } });
    expect(within(screen.getByRole("dialog", { name: "Search pages and records" })).getByRole("link", { name: /Agent Control/ })).toHaveAttribute("href", path);
  });

  it.each([
    "/gate",
    "/gate/session",
    "/ops",
    "/ops/purchases",
    "/sign-in",
    "/forgot-password",
    "/reset-password",
    "/switch-areas",
    "/payments/paystack/return",
    "/",
  ])("strictly bypasses StaffWorkspace on isolated/public route %s with zero admin chrome or queries", (isolatedPath) => {
    expect(isAdminWorkspaceShellRoute(isolatedPath)).toBe(false);
    path = isolatedPath;

    render(
      <PersistentAdminShell>
        <div data-testid="isolated-surface">Standalone content</div>
      </PersistentAdminShell>,
    );

    expect(screen.getByTestId("isolated-surface")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Primary workspace navigation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("unmounts StaffWorkspace cleanly when navigating from an admin route into /gate or /ops", () => {
    path = "/billing";
    const view = render(
      <PersistentAdminShell>
        <p>Billing</p>
      </PersistentAdminShell>,
    );
    expect(screen.getByRole("navigation", { name: "Primary workspace navigation" })).toBeInTheDocument();

    act(() => {
      path = "/gate";
      view.rerender(
        <PersistentAdminShell>
          <p>Isolated Gate</p>
        </PersistentAdminShell>,
      );
    });

    expect(screen.getByText("Isolated Gate")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Primary workspace navigation" })).not.toBeInTheDocument();

    act(() => {
      path = "/ops";
      view.rerender(
        <PersistentAdminShell>
          <p>Isolated Ops</p>
        </PersistentAdminShell>,
      );
    });

    expect(screen.getByText("Isolated Ops")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Primary workspace navigation" })).not.toBeInTheDocument();
  });
});
