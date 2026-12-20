import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import SchoolsListPage from "../app/schools/page";

const mocks = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.write,
  useAction: () => mocks.write,
  useQuery: () => [
    { _id: "active-school", name: "Juniper Steps", slug: "juniper-steps", branchLabel: "Maple Campus", status: "active", createdAt: 0, currentStudentCount: 0, adminEmail: "active@example.test", features: {} },
    { _id: "pending-school", name: "Juniper Crest", slug: "juniper-crest", status: "pending", createdAt: 0, currentStudentCount: 0, features: {} },
    { _id: "suspended-school", name: "Birch Academy", slug: "birch", status: "suspended", createdAt: 0, currentStudentCount: 0, adminEmail: "suspended@example.test", features: {} },
  ],
}));
vi.mock("@school/shared", async importOriginal => ({
  ...await importOriginal<typeof import("@school/shared")>(),
  useAutoAnimate: () => [() => {}],
}));

it("combines named search and status filters while preserving the matching schools' actions", () => {
  render(<SchoolsListPage />);
  const search = screen.getByRole("searchbox", { name: "Search schools" });
  const status = within(screen.getByRole("group", { name: "School status" }));
  const all = status.getByRole("button", { name: "All schools (3)" });
  const pending = status.getByRole("button", { name: "Pending (1)" });
  expect(all).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(search, { target: { value: "maple" } });
  expect(screen.getAllByRole("link", { name: "Site & domains for Juniper Steps, Maple Campus" })).toHaveLength(2);
  expect(screen.queryByRole("link", { name: "Site & domains for Juniper Crest" })).not.toBeInTheDocument();
  fireEvent.click(pending);
  expect(pending).toHaveAttribute("aria-pressed", "true");
  expect(all).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByText("No schools matching filter")).toBeVisible();
  fireEvent.change(search, { target: { value: "juniper" } });
  const [siteLink] = screen.getAllByRole("link", { name: "Site & domains for Juniper Crest" });
  expect(siteLink).toHaveAttribute("href", "/schools/pending-school/site");
  expect(screen.getAllByRole("link", { name: "Assign Admin" })).toHaveLength(2);
  expect(mocks.write).not.toHaveBeenCalled();
});
