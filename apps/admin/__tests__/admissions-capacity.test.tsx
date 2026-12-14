import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import AdmissionsCapacityPage from "../app/admin/admissions/capacity/page";
import { capacityHref, validatedWaitlistReturn } from "../app/admin/admissions/capacity/navigation";

const mocks = vi.hoisted(() => ({
  search: "", replace: vi.fn(), preview: vi.fn(), promote: vi.fn(), success: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }), useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock("@/AuthProvider", () => ({ useAuth: () => ({ workspaceAccess: {
  state: "ready", branch: { schoolId: "school", name: "Demo Academy" }, compatibility: { permissionManaged: true },
  effectiveCapabilities: ["enrollment.applications.list", "enrollment.applications.view_sensitive", "enrollment.decisions.record"],
} }) }));
vi.mock("@/AdminWorkspaceFrame", () => ({ useAdminNavigation: () => ({
  pathname: "/admin/admissions/capacity", sections: [], access: { state: "ready", branch: { schoolId: "school", name: "Demo Academy" } },
}) }));
vi.mock("@school/shared/toast", () => ({ appToast: { success: mocks.success } }));
const entry = { id: "linked", applicantName: "Synthetic applicant", addedAt: 1, status: "waiting", linkedApplication: {
  publicId: "AP-demo", state: "submitted", hasSubmission: true,
} };
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: { selectedEntryId?: string } | "skip") => {
    if (args === "skip") return undefined;
    switch (getFunctionName(ref).split(":").at(-1)) {
      case "getCapacityWorkspaceContext": return { session: { id: "session", name: "Current session" }, term: { id: "term", name: "First Term" }, classes: [{ id: "class", name: "Primary 4" }] };
      case "getClassCapacityOverview": return { activeEnrolled: 2, reservedSeats: 1, seatLimit: 3, remainingSeats: 0, seatsOverLimit: 0, termRevenueForecastMinor: null };
      case "listWaitlistEntries": return { page: [], isDone: true, selectedEntry: args.selectedEntryId === entry.id ? entry : null };
    }
  },
  useQueries: (requests: unknown) => ({ preview: mocks.preview(requests) }),
  useMutation: () => mocks.promote,
}));
const location = { school: "school", session: "session", classId: "class", status: "waiting", entry: "linked" } as const;
const preview = { status: "waiting", isActiveSession: true, activeEnrolled: 2, reservedSeats: 1, occupiedAfter: 4, seatLimit: 3, overrideRequired: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.search = capacityHref(location).split("?")[1];
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterEach(cleanup);

describe("capacity and waitlists", () => {
  it("reopens an exact entry outside the first page, then waits for a new preview", () => {
    mocks.preview.mockReturnValue(undefined);
    const view = render(<AdmissionsCapacityPage />);
    expect(screen.getByRole("dialog", { name: "Review seat offer" })).toBeVisible();
    const application = new URL(screen.getByRole("link", { name: "Open linked application" }).getAttribute("href")!, "https://admin.example.test");
    expect(application.pathname).toBe("/admin/admissions/AP-demo");
    expect(validatedWaitlistReturn(application.searchParams.get("returnTo")!)).toEqual({ school: "school", href: capacityHref(location) });
    expect(screen.getByRole("button", { name: "Confirm seat offer" })).toBeDisabled();
    view.unmount();
    render(<AdmissionsCapacityPage />);
    const ids = new Set(mocks.preview.mock.calls.map(([requests]) => requests.preview.args.reviewRequestId));
    expect(ids.size).toBe(2);
  });

  it("blocks a full class without override authority and requires a reason when authorized", async () => {
    mocks.preview.mockReturnValue({ ...preview, canOverride: false });
    const view = render(<AdmissionsCapacityPage />);
    expect(screen.queryByLabelText("Reason for the extra seat")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm seat offer" })).toBeDisabled();
    mocks.preview.mockReturnValue({ ...preview, canOverride: true });
    view.rerender(<AdmissionsCapacityPage />);
    const button = screen.getByRole("button", { name: "Confirm extra seat" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason for the extra seat"), { target: { value: "Approved class size exception" } });
    let confirm!: () => void;
    mocks.promote.mockReturnValue(new Promise<void>(resolve => { confirm = resolve; }));
    fireEvent.click(button);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.promote).toHaveBeenCalledWith({ schoolId: "school", waitlistEntryId: "linked", idempotencyKey: expect.any(String), overrideReason: "Approved class size exception" });
    confirm();
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Seat reserved"));
  });

  it("opens the exact class for a matching class-context link", () => {
    mocks.search = "schoolId=school&classId=class&sessionId=session&termId=term";
    render(<AdmissionsCapacityPage />);
    expect(screen.getByLabelText("Class")).toHaveValue("class");
    expect(screen.getByRole("heading", { name: "Primary 4 seat capacity" })).toBeVisible();
  });

  it.each(["schoolId=other", "classId=other", "sessionId=other", "termId=other"])("does not fall back to another class for %s", change => {
    const params = new URLSearchParams("schoolId=school&classId=class&sessionId=session&termId=term");
    const [key, value] = change.split("=");
    params.set(key, value);
    mocks.search = params.toString();
    render(<AdmissionsCapacityPage />);
    expect(screen.getByRole("status")).toHaveTextContent("isn’t available in your branch");
    expect(screen.queryByRole("heading", { name: "Primary 4 seat capacity" })).not.toBeInTheDocument();
  });

  it("rejects external destinations and extra or repeated return parameters", () => {
    const href = capacityHref(location);
    for (const bad of [`https://admin.example.test${href}`, "//outside.test", `${href}&entry=other`, `${href}&next=other`, `${href}#other`, "/admin/admissions?entry=linked"]) {
      expect(validatedWaitlistReturn(bad)).toBeNull();
    }
  });
});
