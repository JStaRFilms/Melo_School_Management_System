import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import GroupPage from "../app/admin/group/page";
import GroupError from "../app/admin/group/error";
const mocks = vi.hoisted(() => ({
  directory: vi.fn(),
  query: vi.fn(),
  save: vi.fn(),
  schoolId: "annex",
  isProprietor: false,
  capabilities: [
    "staff.list.view",
    "staff.permissions.manage",
    "audit.branch.view",
  ] as string[],
  push: vi.fn(),
  selectSchool: vi.fn(),
}));
const group = { _id: "group-record-id", slug: "olive-group", name: "Olive Schools", proprietorPersonId: "person-record-id", status: "active" };
const branches = [{ schoolId: "school-record-id", name: "Olive Crest Academy", slug: "olive-lekki", address: "12 School Lane", status: "active", linkedAt: 1 }];
vi.mock("convex/react", () => ({
  usePaginatedQuery: mocks.directory,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => mocks.query(getFunctionName(ref), args),
  useMutation: () => mocks.save,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    selectSchool: mocks.selectSchool,
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: mocks.schoolId },
      effectiveCapabilities: mocks.capabilities,
      membership: mocks.isProprietor ? { personId: group.proprietorPersonId } : { isProprietor: false },
    },
  }),
}));
vi.mock("@school/shared/drafts", () => ({
  useDepartureGuard: () => ({
    requestDeparture: vi.fn().mockResolvedValue(true),
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.schoolId = "annex";
  mocks.isProprietor = false;
  mocks.query.mockReset();
  mocks.directory.mockReturnValue({ results: [], status: "LoadingFirstPage" });
  mocks.capabilities = [
    "staff.list.view",
    "staff.permissions.manage",
    "audit.branch.view",
  ];
});
it("distinguishes loading and empty canonical ownership without fake metrics", () => {
  const view = render(<GroupPage />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading school groups…",
  );
  mocks.directory.mockReturnValue({ results: [], status: "Exhausted" });
  view.rerender(<GroupPage />);
  expect(screen.getByText("No school groups to show")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Administration" })).toHaveAttribute(
    "href",
    "/admin",
  );
});
it("offers a retry when group access cannot be loaded", () => {
  const retry = vi.fn();
  render(<GroupError error={new Error("Group access unavailable")} reset={retry} />);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "active canonical ownership",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});

it("hides governance links outside their target capabilities", () => {
  mocks.capabilities = ["audit.group.view"];
  render(<GroupPage />);
  expect(screen.queryByRole("link", { name: "Administration" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Permissions" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Audit" })).toBeNull();
});

it("opens the only school group automatically and lets its proprietor save a label without exposing record IDs", async () => {
  mocks.isProprietor = true;
  mocks.directory.mockReturnValue({ results: [group], status: "Exhausted" });
  mocks.query.mockImplementation((name: string, args: unknown) => name.endsWith(":getGroupOverview") && args !== "skip"
    ? { group, branches, proprietor: { name: "Paula Adebayo", email: "paula@example.test" } } : undefined);
  mocks.save.mockResolvedValue(null);
  const view = render(<GroupPage />);
  expect(mocks.directory).toHaveBeenCalledWith(expect.anything(), { schoolId: "annex" }, { initialNumItems: 25 });
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/groups:getGroupOverview", { schoolId: "annex", groupId: group._id });
  expect(screen.queryByRole("combobox", { name: "School group" })).not.toBeInTheDocument();
  expect(screen.queryByText(/record-id/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit branch label" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Branch label (optional)" }), { target: { value: "Lekki Campus" } });
  fireEvent.click(screen.getByRole("button", { name: "Save label" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ contextSchoolId: "annex", groupId: group._id, schoolId: branches[0].schoolId, branchLabel: "Lekki Campus" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit branch label" }));
  expect(screen.getByRole("textbox", { name: "Branch label (optional)" })).toBeVisible();
  mocks.schoolId = "hq";
  view.rerender(<GroupPage />);
  expect(screen.queryByRole("textbox", { name: "Branch label (optional)" })).not.toBeInTheDocument();
  expect(mocks.query).toHaveBeenLastCalledWith("functions/academic/groups:getGroupOverview", { schoolId: "hq", groupId: group._id });
});
