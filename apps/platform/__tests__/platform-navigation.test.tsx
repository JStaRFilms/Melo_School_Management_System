import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ServicesLayout from "../app/services/layout";
import { PersistentPlatformShell } from "../lib/PersistentPlatformShell";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), auth: vi.fn(), pathname: "/services" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: mocks.auth }));
vi.mock("@/auth-client", () => ({ authClient: {} }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("convex/react", () => ({ useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
vi.mock("@school/shared", async () => ({
  ChangePasswordModal: () => null,
  ...await import("../../../packages/shared/src/components/MeloLoader"),
}));

afterEach(() => { cleanup(); localStorage.clear(); mocks.pathname = "/services"; vi.clearAllMocks(); vi.restoreAllMocks(); });

it("wraps Services in the Platform menu and exposes labeled destinations and account actions", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: true });
  render(<PersistentPlatformShell><ServicesLayout><main>Existing Services workspace</main></ServicesLayout></PersistentPlatformShell>);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("banner")).toHaveClass("bg-ui-surface", "text-ui-fg");
  const menu = screen.getByRole("button", { name: "Platform menu" });
  fireEvent.click(menu);
  const dialog = within(screen.getByRole("dialog", { name: "Platform menu" }));
  expect(dialog.getByRole("link", { name: "Services" })).toHaveAttribute("aria-current", "page");
  expect(dialog.getByRole("link", { name: "Commercial" })).toHaveAttribute("href", "/commercial");
  expect(dialog.getByRole("button", { name: "Sign out" })).toBeVisible();
  const theme = dialog.getByRole("button", { name: "Color theme" });
  expect(theme).toHaveAccessibleDescription("Light");
  fireEvent.click(theme);
  fireEvent.click(dialog.getByRole("button", { name: "Dark" }));
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.getByRole("main").parentElement).toHaveClass("bg-ui-bg", "text-ui-fg");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(menu).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "Color theme" })).toHaveAccessibleDescription("Dark");
});

it("keeps the Platform header mounted across sibling routes and bypasses auth routes", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: true });
  mocks.pathname = "/schools";
  const view = render(<PersistentPlatformShell><p>Schools</p></PersistentPlatformShell>);
  const header = screen.getByRole("banner");

  for (const nextPath of ["/groups", "/audit", "/commercial", "/services"]) {
    mocks.pathname = nextPath;
    view.rerender(<PersistentPlatformShell><p>{nextPath}</p></PersistentPlatformShell>);
    expect(screen.getByRole("banner")).toBe(header);
  }

  mocks.pathname = "/sign-in";
  view.rerender(<PersistentPlatformShell><p>Platform sign in</p></PersistentPlatformShell>);
  expect(screen.queryByRole("banner")).not.toBeInTheDocument();
  expect(screen.getByText("Platform sign in")).toBeInTheDocument();
});

it("uses the saved dark theme while checking Platform access and mounts content when ready", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.setItem("melo:admin-theme", "dark");
  mocks.auth.mockReturnValue({ isAuthenticated: false, isLoading: true, isPlatformAdmin: false });
  const view = <PersistentPlatformShell><ServicesLayout><main>Existing Services workspace</main></ServicesLayout></PersistentPlatformShell>;
  const { rerender } = render(view);
  expect(screen.getByRole("status")).toHaveClass("melo-loader-fullscreen");
  expect(screen.getByRole("status")).toHaveTextContent("Checking Platform access…");
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.queryByRole("main")).not.toBeInTheDocument();

  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: true });
  rerender(<PersistentPlatformShell><ServicesLayout><main>Existing Services workspace</main></ServicesLayout></PersistentPlatformShell>);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByRole("main")).toHaveTextContent("Existing Services workspace");
});

it("does not mount the Services body for a signed-in non-Platform account", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: false });
  render(<PersistentPlatformShell><ServicesLayout><main>Existing Services workspace</main></ServicesLayout></PersistentPlatformShell>);
  expect(screen.queryByRole("main")).not.toBeInTheDocument();
  expect(mocks.replace).toHaveBeenCalledWith("/sign-in?error=unauthorized");
});
