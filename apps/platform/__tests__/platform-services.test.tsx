import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import PlatformServicesPage from "../app/services/page";
import type { Id } from "../../../packages/convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  resumeQueue: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    mocks.query(getFunctionName(ref), args),
  useMutation: () => mocks.resumeQueue,
}));

vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@school/shared/toast", () => ({
  appToast: { success: mocks.toastSuccess, error: mocks.toastError },
  getErrorMessage: (_e: unknown, fallback: string) => fallback,
}));

const sampleObservability = {
  today: {
    utcDate: "2026-09-10",
    sentCount: 84,
    failedCount: 2,
    rateLimitedCount: 1,
    quotaPausedCount: 15,
    unconfirmedCount: 0,
    reservedCount: 0,
    dailyCap: 100,
  },
  monthToDate: {
    utcMonth: "2026-09",
    sentCount: 412,
    failedCount: 5,
    rateLimitedCount: 2,
    quotaPausedCount: 25,
    unconfirmedCount: 0,
    monthlyCap: 3000,
  },
  attentionCampaigns: [
    {
      campaignId: "camp-paused" as Id<"commsCampaigns">,
      schoolId: "school-1" as Id<"schools">,
      schoolName: "Olive Blessed Academy",
      triggerKind: "result_release",
      audienceKind: "parents",
      status: "paused_quota",
      scheduledFor: Date.parse("2026-09-10T08:00:00Z"),
      pauseResumeAt: Date.parse("2026-09-11T00:05:00Z"),
      updatedAt: Date.parse("2026-09-10T08:05:00Z"),
      totalRecipients: 40,
      sentCount: 25,
      failedCount: 0,
      pausedCount: 15,
      lastErrorCode: "daily_quota_limit",
    },
  ],
  perSchool30Day: [
    { schoolId: "school-1" as Id<"schools">, schoolName: "Olive Blessed Academy", sentCount: 250 },
    { schoolId: "school-2" as Id<"schools">, schoolName: "Cedar Crest School", sentCount: 162 },
  ],
  perSchool30DayTruncated: false,
  lastSuccessAt: Date.parse("2026-09-10T08:04:00Z"),
  lastErrorAt: Date.parse("2026-09-10T08:05:00Z"),
  lastErrorCode: "daily_quota_limit",
  configuredSenderStatus: {
    domain: "melo.school",
    configured: true,
    hasApiKey: true,
    hasFromAddress: true,
    hasPortalBaseUrl: true,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockReturnValue(sampleObservability);
  mocks.resumeQueue.mockResolvedValue({ scheduledCount: 1, hasMore: false });
});

afterEach(() => {
  cleanup();
});

describe("PlatformServicesPage", () => {
  it("renders Resend quota meters, sender domain status, attention queue, and 30-day school breakdown", () => {
    render(<PlatformServicesPage />);

    expect(screen.getByRole("heading", { name: "Platform Services" })).toBeInTheDocument();
    expect(screen.getByText("Resend Email Health")).toBeInTheDocument();
    expect(screen.getByText("melo.school")).toBeInTheDocument();
    expect(screen.getByText("84%")).toBeInTheDocument();
    expect(screen.getByText("14%")).toBeInTheDocument();
    expect(screen.getAllByText("Olive Blessed Academy").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Cedar Crest School")).toBeInTheDocument();
    expect(screen.getByText("250 emails")).toBeInTheDocument();
    expect(screen.getByText(/UTC daily reset in/)).toBeInTheDocument();
  });

  it("resumes all paused campaigns or a single paused campaign", async () => {
    render(<PlatformServicesPage />);

    fireEvent.click(screen.getByRole("button", { name: /Resume paused queue now \(1\)/ }));
    await waitFor(() => expect(mocks.resumeQueue).toHaveBeenCalledWith({}));

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() =>
      expect(mocks.resumeQueue).toHaveBeenCalledWith({
        campaignId: "camp-paused",
      }),
    );
  });
});
