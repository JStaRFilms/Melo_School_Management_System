import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { WorkspaceAccessSummary } from "@school/shared/workspace-access";
import {
  PersistentTeacherShell,
  isTeacherWorkspaceFullBleedRoute,
  isTeacherWorkspaceShellRoute,
} from "../lib/PersistentTeacherShell";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  signOut: vi.fn(),
  departure: vi.fn(),
}));

let path = "/";

const ready: Extract<WorkspaceAccessSummary, { state: "ready" }> = {
  state: "ready",
  branch: { schoolId: "school-1", name: "Villanova School", slug: "villanova", status: "active" },
  membership: null,
  displayTitle: "Teacher",
  effectiveCapabilities: ["academic.assessments.enter", "academic.report_cards.preview"],
  compatibility: {
    mode: "legacy_default",
    permissionManaged: false,
    legacyUserId: "teacher-1",
    legacyRole: "teacher",
    legacyIsSchoolAdmin: false,
    adminParity: "not_applicable",
    legacyDefaultSchoolId: "school-1",
  },
  teacherAssignments: { source: "domain_checks_required", legacyTeacherId: "teacher-1" },
};

vi.mock("convex/react", () => ({
  useQuery: (...args: unknown[]) => mocks.query(...args),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
vi.mock("@/lib/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/lib/auth-client", () => ({ authClient: { changePassword: vi.fn() } }));
vi.mock("@school/shared/drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@school/shared/drafts")>()),
  useDepartureGuard: () => ({ requestDeparture: mocks.departure }),
}));
vi.mock("@/lib/AuthProvider", () => ({
  useAuth: () => ({
    session: { user: { id: "teacher-1", name: "Joan Teacher", role: "teacher" } },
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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.clearAllMocks();
  path = "/";
  mocks.departure.mockResolvedValue(true);
  mocks.query.mockImplementation((ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref).includes("hasTeacherAssignments")) return true;
    return { schoolId: "school-1", name: "Villanova School", status: "active", features: { curriculum: true } };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PersistentTeacherShell", () => {
  it("keeps the Teacher shell DOM nodes mounted across home, assessments, enrollment, and planning", () => {
    const view = render(
      <PersistentTeacherShell>
        <p>Teacher Home</p>
      </PersistentTeacherShell>,
    );

    const header = view.container.querySelector(".workspace-print-pane > header");
    expect(header).not.toBeNull();
    const nav = screen.getByRole("navigation", { name: "Primary workspace navigation" });
    const main = screen.getByRole("main");

    for (const [nextPath, expectedFullBleed] of [
      ["/assessments/exams/entry", false],
      ["/enrollment/subjects", false],
      ["/planning", true],
      ["/planning/library", true],
      ["/", false],
    ] as const) {
      path = nextPath;
      view.rerender(
        <PersistentTeacherShell>
          <p>{nextPath}</p>
        </PersistentTeacherShell>,
      );

      expect(view.container.querySelector(".workspace-print-pane > header")).toBe(header);
      expect(screen.getByRole("navigation", { name: "Primary workspace navigation" })).toBe(nav);
      expect(screen.getByRole("main")).toBe(main);
      expect(isTeacherWorkspaceFullBleedRoute(nextPath)).toBe(expectedFullBleed);
    }
  });

  it.each(["/sign-in", "/forgot-password", "/reset-password", "/invite/abc", "/switch-areas"])(
    "bypasses StaffWorkspace on non-workspace route %s",
    (route) => {
      expect(isTeacherWorkspaceShellRoute(route)).toBe(false);
      path = route;
      render(
        <PersistentTeacherShell>
          <p>Auth route</p>
        </PersistentTeacherShell>,
      );
      expect(screen.getByText("Auth route")).toBeInTheDocument();
      expect(screen.queryByRole("banner")).not.toBeInTheDocument();
      expect(mocks.query).not.toHaveBeenCalled();
    },
  );
});
