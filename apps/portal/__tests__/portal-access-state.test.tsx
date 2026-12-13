// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import PortalLayout from "../app/(portal)/layout";
import { AuthProvider } from "../lib/AuthProvider";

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
vi.mock("convex/react", () => ({ useQuery: mocks.query }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@school/shared/drafts", () => ({ WorkspaceConnectionStatus: () => null }));
vi.mock("@school/shared", () => ({
  AuthoritativeForbiddenView: ({ message }: { message: string }) => <p role="alert">{message}</p>,
  MeloLoader: ({ message }: { message: string }) => <p role="status">{message}</p>,
  WorkspaceNavbar: ({ children }: { children: ReactNode }) => <>{children}</>,
  getWorkspaceModuleDenial: () => null,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([false, true])("uses the settled Portal access decision (%s) when the legacy viewer is absent", (allowed) => {
  const responses: { viewer?: null; portalAccess?: boolean } = {};
  mocks.query.mockImplementation((reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    switch (getFunctionName(reference)) {
      case "functions/auth:getViewerContext": return responses.viewer;
      case "functions/portal:canAccessPortal": return responses.portalAccess;
      case "functions/portal:getPortalShellContext":
        return { schoolId: "school", selectedStudentId: "student", viewerRole: "parent", viewerName: "Example Guardian" };
      case "functions/academic/schoolBranding:getCurrentSchoolBranding": return null;
    }
  });

  const page = () => <PortalLayout>Portal home</PortalLayout>;
  const { rerender } = render(page(), { wrapper: AuthProvider });
  expect(screen.getByRole("status")).toHaveTextContent("Preparing your portal");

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
});
