// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { deriveSchoolTheme } from "@school/shared/theme";
import { afterEach, expect, it, vi } from "vitest";
import PortalLayout from "../app/(portal)/layout";
import { AuthProvider } from "../lib/AuthProvider";
import { usePortalBootstrap } from "../lib/PortalBootstrapContext";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  replace: vi.fn(),
  session: {
    user: { id: "account", name: "Example Guardian", email: "guardian@example.test" },
    session: { id: "session", expiresAt: "2099-01-01" },
  },
}));

vi.mock("@/auth-client", () => ({
  authClient: { useSession: () => ({ data: mocks.session, isPending: false, error: null }) },
}));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("convex/react", () => ({ useQuery: mocks.query, useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }), useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@school/shared", async importOriginal => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  AuthoritativeForbiddenView: ({ message }: { message: string }) => <p role="alert">{message}</p>,
  getWorkspaceModuleDenial: () => null,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

it.each([false, true])("uses the settled Portal access decision (%s) when the legacy viewer is absent", (allowed) => {
  const responses: { viewer?: null; portalAccess?: boolean } = {};
  mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(reference)) {
      case "functions/auth:getViewerContext": return responses.viewer;
      case "functions/portal:getPortalBootstrap":
        if (responses.portalAccess === undefined) return undefined;
        return responses.portalAccess
          ? {
              canAccessPortal: true,
              shellContext: { schoolId: "school", selectedStudentId: "student", viewerRole: "parent", viewerName: "Example Guardian" },
              schoolBranding: null,
            }
          : { canAccessPortal: false, shellContext: null, schoolBranding: null };
    }
  });

  const page = () => <PortalLayout>Portal home</PortalLayout>;
  localStorage.setItem("melo:admin-theme", "dark");
  const { rerender } = render(page(), { wrapper: AuthProvider });
  expect(screen.getByRole("status")).toHaveTextContent("Preparing your portal");
  expect(screen.getByRole("status")).toHaveClass("melo-loader-fullscreen");
  expect(document.documentElement).toHaveClass("dark");

  // Cover both query completion orders.
  if (allowed) responses.viewer = null;
  else responses.portalAccess = false;
  rerender(page());
  expect(screen.getByRole("status")).toHaveTextContent("Preparing your portal");
  expect(screen.queryByText("Portal home")).not.toBeInTheDocument();

  responses.viewer = null;
  responses.portalAccess = allowed;
  rerender(page());
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  if (allowed) {
    expect(screen.getByText("Portal home")).toBeInTheDocument();
  } else {
    expect(screen.getByRole("alert")).toHaveTextContent("This account is not linked to an accessible student or family.");
    expect(screen.queryByText("Portal home")).not.toBeInTheDocument();
  }
  expect(mocks.replace).not.toHaveBeenCalled();

  const calledFunctions = new Set(mocks.query.mock.calls.map(([ref]) => getFunctionName(ref)));
  expect(calledFunctions.has("functions/portal:getPortalBootstrap")).toBe(true);
  expect(calledFunctions.has("functions/portal:canAccessPortal")).toBe(false);
  expect(calledFunctions.has("functions/portal:getPortalShellContext")).toBe(false);
  expect(calledFunctions.has("functions/academic/schoolBranding:getCurrentSchoolBranding")).toBe(false);
});

it("applies the selected child's school theme, preserves child context in the dock, and provides bootstrap context", () => {
  const primaryColor = "#173731";
  const accentColor = "#1d4ed8";
  mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(reference)) {
      case "functions/auth:getViewerContext": return null;
      case "functions/portal:getPortalBootstrap":
        return {
          canAccessPortal: true,
          shellContext: { schoolId: "school", selectedStudentId: "student", viewerRole: "parent", viewerName: "Example Guardian" },
          schoolBranding: { schoolId: "school", status: "active", name: "School", theme: { primaryColor, accentColor } },
        };
    }
  });

  function BootstrapProbe() {
    const bootstrap = usePortalBootstrap();
    return <span data-testid="bootstrap-student">{bootstrap?.selectedStudentId ?? "none"}</span>;
  }

  render(<PortalLayout><BootstrapProbe />Portal home</PortalLayout>, { wrapper: AuthProvider });
  expect(screen.getByTestId("bootstrap-student")).toHaveTextContent("student");
  const control = screen.getByRole("button", { name: "Color theme" });
  expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  expect(within(screen.getByRole("banner")).getByRole("status")).toHaveTextContent("Browser offline");
  onLine.mockRestore();
  fireEvent(window, new Event("online"));
  const shell = screen.getByRole("main").closest<HTMLElement>(".melo-first-bell");
  expect(control).toHaveAccessibleDescription("Light");
  expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primaryColor, accentColor, "light")["--school-primary-surface"]);

  fireEvent.click(control);
  fireEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(shell).toHaveClass("dark");
  expect(shell?.style.getPropertyValue("--school-primary-surface")).toBe(deriveSchoolTheme(primaryColor, accentColor, "dark")["--school-primary-surface"]);
  expect(within(screen.getByRole("navigation", { name: "Mobile workspace navigation" })).getByRole("link", { name: "Report Cards" })).toHaveAttribute("href", "/report-cards?studentId=student");
});
