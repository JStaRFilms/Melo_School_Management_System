import { beforeEach, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import { render, screen, within } from "@testing-library/react";
import AdminManagementPage from "../app/admin/page";
import AuditPage from "../app/admin/audit/page";

const mocks = vi.hoisted(() => ({
  capabilities: ["staff.list.view"] as string[],
  permissionManaged: true,
  isProprietor: false,
}));

vi.mock("convex/react", () => ({
  useQuery: (reference: string | FunctionReference<"query">) => {
    const name = typeof reference === "string" ? reference : getFunctionName(reference);
    if (name.endsWith(":hasViewerCapability")) return false;
    if (name.endsWith(":listSchoolAdmins")) return { viewerUserId: "viewer", leadAdmin: null, admins: [] };
    if (name.includes("audit")) return undefined;
    return [];
  },
  useConvex: vi.fn(),
  useMutation: vi.fn(),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
}));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: "school" },
      effectiveCapabilities: mocks.capabilities,
      membership: { isProprietor: mocks.isProprietor },
      compatibility: { permissionManaged: mocks.permissionManaged },
    },
  }),
}));
vi.mock("../app/admin/components/StaffDirectorySection", () => ({ StaffDirectorySection: () => <div>Other staff directory</div> }));
vi.mock("../app/admin/components/AdminCreationForm", () => ({
  AdminCreationForm: () => <div>Admin creation controls</div>,
}));
vi.mock("../app/admin/components/LeadProtectionSection", () => ({ LeadProtectionSection: () => null }));
vi.mock("../app/admin/components/TeacherPromotionSection", () => ({
  TeacherPromotionSection: () => <div>Teacher promotion controls</div>,
}));
vi.mock("../app/admin/components/AdminDirectorySection", () => ({
  AdminDirectorySection: ({
    canManagePermissions,
    canSuspendAdmins,
  }: {
    canManagePermissions: boolean;
    canSuspendAdmins: boolean;
  }) => (
    <div>
      lifecycle:{String(canManagePermissions)}:{String(canSuspendAdmins)}
    </div>
  ),
}));

beforeEach(() => {
  mocks.capabilities = ["staff.list.view"];
  mocks.permissionManaged = true;
  mocks.isProprietor = false;
});

it("keeps lifecycle controls hidden from directory-only viewers", () => {
  render(<AdminManagementPage />);

  expect(screen.queryByText("Admin creation controls")).not.toBeInTheDocument();
  expect(screen.queryByText("Teacher promotion controls")).not.toBeInTheDocument();
  expect(screen.getByText("lifecycle:false:false")).toBeInTheDocument();
});

it("does not show administrator creation to a non-proprietor delegate", () => {
  mocks.capabilities = [
    "staff.list.view",
    "staff.onboard",
    "staff.permissions.manage",
  ];
  render(<AdminManagementPage />);

  expect(screen.queryByText("Admin creation controls")).not.toBeInTheDocument();
  expect(screen.getByText("Teacher promotion controls")).toBeInTheDocument();
});

it("shows lifecycle controls only with their operation capabilities", () => {
  mocks.capabilities = [
    "staff.list.view",
    "staff.onboard",
    "staff.permissions.manage",
    "staff.account.suspend",
  ];
  mocks.isProprietor = true;
  render(<AdminManagementPage />);

  expect(screen.getByText("Admin creation controls")).toBeInTheDocument();
  expect(screen.getByText("Teacher promotion controls")).toBeInTheDocument();
  expect(screen.getByText("lifecycle:true:true")).toBeInTheDocument();
});

it.each([
  ["audit.group.view", "School group", "/admin/group"],
  ["staff.permissions.manage", "Staff permissions", "/admin/permissions"],
  ["permissions.manage", "Staff permissions", "/admin/permissions"],
  ["audit.branch.view", "Audit explorer", "/admin/audit"],
  ["audit.view", "Audit explorer", "/admin/audit"],
])("shows the matching governance link only with %s", (capability, name, href) => {
  const view = render(<AdminManagementPage />);
  expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();

  mocks.capabilities.push(capability);
  view.rerender(<AdminManagementPage />);
  const main = within(screen.getByRole("main"));
  const governance = within(main.getByRole("navigation", { name: "Governance" }));
  expect(governance.getByRole("link", { name })).toHaveAttribute("href", href);
  expect(governance.getAllByRole("link")).toHaveLength(1);
});

it("does not advertise cross-governance routes in Audit without their capabilities", () => {
  mocks.capabilities = ["audit.branch.view"];
  const view = render(<AuditPage />);
  const related = ["Administration", "School group", "Permissions"];
  for (const name of related) expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
  mocks.capabilities.push("audit.group.view", "staff.list.view", "staff.permissions.manage");
  view.rerender(<AuditPage />);
  for (const name of related) expect(screen.getByRole("link", { name })).toBeVisible();
});
