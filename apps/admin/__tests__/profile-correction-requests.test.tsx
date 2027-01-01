import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DepartureGuardProvider } from "@school/shared/drafts";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import ProfileCorrectionRequestsPage from "../app/academic/students/profile-corrections/page";

vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: { state: "ready", branch: { schoolId: "school" }, compatibility: { legacyUserId: "operator", legacyIsSchoolAdmin: true }, effectiveCapabilities: ["enrollment.intakes.manage"] } }) }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
const row = (requestId: string, currentAccess: boolean) => ({ requestId, createdAt: 1, state: "requested", currentAccess, revision: 0,
  requestedScope: { parentFields: ["phone"], childFields: [] } });
vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ status: "Exhausted", loadMore: vi.fn(), results: [row("req-aaaaaa", true), row("req-bbbbbb", false)] }),
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));
afterEach(cleanup);

it("lists requests with a status badge and only lets verified requests be selected", async () => {
  render(<ProfileCorrectionRequestsPage />, { wrapper: DepartureGuardProvider });
  expect(screen.getByText("Access changed")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review request bbbbbb" })).toBeNull();
  const review = screen.getByRole("button", { name: "Review request aaaaaa" });
  expect(review).toHaveTextContent("Review");
  fireEvent.click(review);
  expect(await screen.findByText("Loading restricted request details…")).toBeVisible();
  expect(review).toHaveAttribute("aria-pressed", "true");
  expect(review).toHaveTextContent("Selected");
  expect(screen.getByRole("status")).toHaveTextContent("Loading restricted request details");
});
