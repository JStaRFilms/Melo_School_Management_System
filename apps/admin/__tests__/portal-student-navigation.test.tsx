import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { expect, it, vi } from "vitest";
import PortalLayout from "../../portal/app/(portal)/layout";

const mocks = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), query: vi.fn() }));

vi.mock("convex/react", () => ({
  useQuery: (functionReference: FunctionReference<"query">, args: unknown) => {
    const reference = getFunctionName(functionReference);
    mocks.query(reference, args);
    if (reference.includes("canAccessPortal")) return true;
    if (reference.includes("getPortalShellContext")) return { schoolId: "source-school", selectedStudentId: "resolved-student", viewerRole: "parent" };
    if (reference.includes("getCurrentSchoolBranding")) return { name: "Source School", status: "active", logoUrl: null, theme: { primaryColor: "#123456", accentColor: "#654321" } };
    return undefined;
  },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report-cards",
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams("studentId=requested-student"),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({ session: { user: { name: "Parent", role: "parent" } }, signOut: vi.fn(), isAuthenticated: true, isLoading: false }),
}));
vi.mock("@/auth-client", () => ({ authClient: { changePassword: vi.fn() } }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared", () => ({
  AuthoritativeForbiddenView: () => <p>Forbidden</p>,
  MeloLoader: ({ message }: { message: string }) => <p>{message}</p>,
  SchoolSuspendedLockScreen: () => <p>Suspended</p>,
  getWorkspaceModuleDenial: () => null,
  WorkspaceNavbar: ({ renderLink, accountSettingsHref, children }: {
    renderLink: (props: { href: string; className?: string; children: ReactNode }) => ReactNode;
    accountSettingsHref?: string;
    children: ReactNode;
  }) => <nav>
    {renderLink({ href: "/billing?tab=invoices#current", children: "Billing" })}
    {accountSettingsHref && renderLink({ href: accountSettingsHref, children: "Settings" })}
    {children}
  </nav>,
}));

it("carries the server-resolved student through portal navigation links", () => {
  render(<PortalLayout><p>Portal content</p></PortalLayout>);

  expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute(
    "href",
    "/billing?tab=invoices&studentId=resolved-student#current",
  );
  expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "/settings?schoolId=source-school&studentId=resolved-student",
  );
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("getPortalShellContext"),
    { studentId: "requested-student" },
  );
});
