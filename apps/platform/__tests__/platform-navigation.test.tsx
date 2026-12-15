import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ServicesLayout from "../app/services/layout";

const mocks = vi.hoisted(() => ({ replace: vi.fn(), auth: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/services", useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/AuthProvider", () => ({ useAuth: mocks.auth }));
vi.mock("@/auth-client", () => ({ authClient: {} }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("convex/react", () => ({ useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
vi.mock("@school/shared", async () => ({
  ChangePasswordModal: () => null,
  ...await import("../../../packages/shared/src/components/MeloLoader"),
}));

afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); vi.restoreAllMocks(); });

it("wraps Services in the Platform menu and exposes labeled destinations and account actions", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: true });
  render(<ServicesLayout><main>Existing Services workspace</main></ServicesLayout>);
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

it("uses the saved dark theme while checking Platform access and mounts content when ready", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.setItem("melo:admin-theme", "dark");
  mocks.auth.mockReturnValue({ isAuthenticated: false, isLoading: true, isPlatformAdmin: false });
  const view = <ServicesLayout><main>Existing Services workspace</main></ServicesLayout>;
  const { rerender } = render(view);
  expect(screen.getByRole("status")).toHaveClass("melo-loader-fullscreen");
  expect(screen.getByRole("status")).toHaveTextContent("Checking Platform access…");
  expect(document.documentElement).toHaveClass("dark");
  expect(screen.queryByRole("main")).not.toBeInTheDocument();

  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: true });
  rerender(<ServicesLayout><main>Existing Services workspace</main></ServicesLayout>);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByRole("main")).toHaveTextContent("Existing Services workspace");
});

it("does not mount the Services body for a signed-in non-Platform account", () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  mocks.auth.mockReturnValue({ isAuthenticated: true, isLoading: false, isPlatformAdmin: false });
  render(<ServicesLayout><main>Existing Services workspace</main></ServicesLayout>);
  expect(screen.queryByRole("main")).not.toBeInTheDocument();
  expect(mocks.replace).toHaveBeenCalledWith("/sign-in?error=unauthorized");
});
