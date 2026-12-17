import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { expect, it, vi } from "vitest";
import GroupPage from "../app/admin/group/page";

const mocks = vi.hoisted(() => ({ save: vi.fn(), query: vi.fn(), schoolId: "annex" }));
const group = { _id: "group-record-id", slug: "olive-group", name: "Olive Schools", proprietorPersonId: "person-record-id", status: "active" };
const branches = [{ schoolId: "school-record-id", name: "Olive Crest Academy", slug: "olive-lekki", address: "12 School Lane", status: "active", linkedAt: 1 }];
vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ results: [group], status: "Exhausted" }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    mocks.query(getFunctionName(ref), args);
    if (getFunctionName(ref).endsWith(":getGroupOverview") && args !== "skip") {
      return { group, branches, proprietor: { name: "Paula Adebayo", email: "paula@example.test" } };
    }
  },
  useMutation: () => mocks.save,
}));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: mocks.schoolId }, effectiveCapabilities: [], membership: { personId: group.proprietorPersonId } } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@school/shared/drafts", () => ({ useDepartureGuard: () => ({ requestDeparture: vi.fn() }) }));

it("opens the only school group automatically and lets its proprietor save a label without exposing record IDs", async () => {
  mocks.save.mockResolvedValue(null);
  render(<GroupPage />);
  expect(mocks.query).toHaveBeenCalledWith("functions/academic/groups:getGroupOverview", { schoolId: "annex", groupId: group._id });
  expect(screen.queryByRole("combobox", { name: "School group" })).not.toBeInTheDocument();
  for (const text of [group.slug, "Paula Adebayo", "paula@example.test", branches[0].slug, branches[0].address]) {
    expect(screen.getByText(text, { exact: false })).toBeVisible();
  }
  expect(screen.queryByText(/record-id/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit branch label" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Branch label (optional)" }), { target: { value: "Lekki Campus" } });
  fireEvent.click(screen.getByRole("button", { name: "Save label" }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ contextSchoolId: "annex", groupId: group._id, schoolId: branches[0].schoolId, branchLabel: "Lekki Campus" }));
  expect(await screen.findByRole("button", { name: "Edit branch label" })).toBeVisible();
});

it("remounts the group controls before querying for another branch", () => {
  const view = render(<GroupPage />);
  fireEvent.click(screen.getByRole("button", { name: "Edit branch label" }));
  expect(screen.getByRole("textbox", { name: "Branch label (optional)" })).toBeVisible();
  mocks.schoolId = "hq";
  view.rerender(<GroupPage />);
  expect(screen.queryByRole("textbox", { name: "Branch label (optional)" })).not.toBeInTheDocument();
  expect(mocks.query).toHaveBeenLastCalledWith("functions/academic/groups:getGroupOverview", { schoolId: "hq", groupId: group._id });
});
