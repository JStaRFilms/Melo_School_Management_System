import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "./render-with-privacy";
import { afterEach, expect, it, vi } from "vitest";
import PlatformServicesPage from "../app/services/page";

const mocks = vi.hoisted(() => ({ query: vi.fn(), resume: vi.fn() }));
vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("convex/react", () => ({
  useQuery: (_reference: unknown, args: unknown) => mocks.query(args),
  useMutation: () => mocks.resume,
}));
vi.mock("@school/shared/toast", () => ({ appToast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("updates the quota query when the countdown reaches midnight UTC", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-30T23:59:59Z"));
  render(<PlatformServicesPage />);
  expect(screen.getByText("UTC daily reset in 00h 00m 01s")).toBeVisible();
  expect(mocks.query).toHaveBeenLastCalledWith({ utcDate: "2026-09-30", utcMonth: "2026-09", windowStartMs: Date.parse("2026-09-01T00:00:00Z") });

  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.getByText("UTC daily reset in 24h 00m 00s")).toBeVisible();
  expect(mocks.query).toHaveBeenLastCalledWith({ utcDate: "2026-10-01", utcMonth: "2026-10", windowStartMs: Date.parse("2026-09-02T00:00:00Z") });
});

it("only requests campaign or queue resumption after confirmation", async () => {
  localStorage.setItem("melo.platform.streamPrivacy", "true");
  mocks.query.mockReturnValue({
    today: { utcDate: "2026-09-18", sentCount: 98, dailyCap: 100, reservedCount: 0, quotaPausedCount: 7, rateLimitedCount: 1, failedCount: 3 },
    monthToDate: { utcMonth: "2026-09", sentCount: 1218, monthlyCap: 3000, quotaPausedCount: 7, rateLimitedCount: 1, failedCount: 3 },
    configuredSenderStatus: { configured: true, domain: "melo.example" },
    attentionCampaigns: [{ campaignId: "campaign-one", schoolName: "Juniper Steps", triggerKind: "fee_notice", audienceKind: "parents", status: "paused_quota", sentCount: 98, totalRecipients: 105, pausedCount: 7, failedCount: 0 }],
    perSchool30Day: [{ schoolId: "school-one", schoolName: "Juniper Steps", sentCount: 98 }],
  });
  mocks.resume.mockResolvedValue({ scheduledCount: 1 });
  render(<PlatformServicesPage />);

  expect(screen.getAllByRole("button", { name: "Reveal hidden name" })).toHaveLength(2);
  expect(document.body.innerHTML).not.toContain("Juniper Steps");
  fireEvent.click(screen.getByRole("button", { name: "Resume campaign" }));
  const firstDialog = within(screen.getByRole("dialog", { name: "Resume campaign?" }));
  expect(document.body.innerHTML).not.toContain("Juniper Steps");
  expect(firstDialog.getByRole("button", { name: "Reveal hidden name" })).toBeVisible();
  expect(mocks.resume).not.toHaveBeenCalled();
  fireEvent.click(firstDialog.getByRole("button", { name: "Cancel" }));
  expect(mocks.resume).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Resume campaign" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Resume campaign?" })).getByRole("button", { name: "Resume campaign" }));
  await waitFor(() => expect(mocks.resume).toHaveBeenCalledWith({ campaignId: "campaign-one" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole("button", { name: "Resume paused queue (1)" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Resume paused queue?" })).getByRole("button", { name: "Resume paused queue" }));
  await waitFor(() => expect(mocks.resume).toHaveBeenLastCalledWith({}));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
