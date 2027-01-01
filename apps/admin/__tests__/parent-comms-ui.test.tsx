import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { Id } from "../../../packages/convex/_generated/dataModel";
import { ClassReleasePanel } from "../app/assessments/report-cards/release/ClassReleasePanel";
import { CommunicationsSettingsCard } from "../app/admin/settings/components/CommunicationsSettingsCard";
import { EventCreationForm } from "../app/academic/events/components/EventCreationForm";
import EventsPage from "../app/academic/events/page";
import CommunicationsPage from "../app/admin/communications/page";
import SchoolSettingsPage from "../app/admin/settings/page";
import { parseWallClockInTimezone } from "../lib/commsSchedule";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  paginatedQuery: vi.fn(),
  loadMore: vi.fn(),
  release: vi.fn(),
  cancelScheduled: vi.fn(),
  revokeRelease: vi.fn(),
  exclude: vi.fn(),
  restore: vi.fn(),
  updateCommsSettings: vi.fn(),
  updateProfile: vi.fn(),
  saveReportAsset: vi.fn(),
  cancelCampaign: vi.fn(),
  retryFailed: vi.fn(),
  sendTestEmail: vi.fn(),
  archiveEvent: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn(),
  capabilities: [
    "comms.outbox.view",
    "comms.parents.send",
    "settings.general.edit",
    "academic.report_cards.publish_final",
    "academic.report_cards.revoke_release",
  ] as string[],
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return mocks.query(getFunctionName(ref), args);
  },
  usePaginatedQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return { results: [], status: "LoadingFirstPage", loadMore: mocks.loadMore };
    return mocks.paginatedQuery(getFunctionName(ref), args);
  },
  useMutation: (ref: FunctionReference<"mutation">) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":cancelScheduledClassRelease")) return mocks.cancelScheduled;
    if (name.endsWith(":revokeClassRelease")) return mocks.revokeRelease;
    if (name.endsWith(":excludeStudent")) return mocks.exclude;
    if (name.endsWith(":restoreExcludedStudent")) return mocks.restore;
    if (name.endsWith(":updateSchoolProfile")) return mocks.updateProfile;
    if (name.endsWith(":updateSchoolCommsSettings")) return mocks.updateCommsSettings;
    if (name.endsWith(":cancelCommsCampaign")) return mocks.cancelCampaign;
    if (name.endsWith(":retryFailedCommsDeliveries")) return mocks.retryFailed;
    if (name.endsWith(":archiveEvent")) return mocks.archiveEvent;
    return mocks.release;
  },
  useAction: (ref: FunctionReference<"action">) => getFunctionName(ref).endsWith(":saveSchoolReportAsset") ? mocks.saveReportAsset : mocks.sendTestEmail,
}));

vi.mock("@/convex-runtime", () => ({ isConvexConfigured: () => true }));
vi.mock("@/AuthProvider", () => ({
  useAuth: () => ({
    workspaceAccess: {
      state: "ready",
      branch: { schoolId: "school-1", name: "Olive Blessed School" },
      effectiveCapabilities: mocks.capabilities,
    },
  }),
}));
vi.mock("@school/shared/toast", () => ({
  appToast: { success: mocks.toastSuccess, info: mocks.toastInfo, warning: mocks.toastWarning, error: mocks.toastError },
  getErrorMessage: (_e: unknown, fallback: string) => fallback,
}));
vi.mock("../app/admin/settings/components/SettingsNavigationTabs", () => ({
  SettingsNavigationTabs: () => <nav>Settings navigation</nav>,
}));
vi.mock("../app/admin/group/GroupBranding", () => ({
  BranchBrandingEditor: () => null,
}));

const schoolId = "school-1" as Id<"schools">;
const selection = { sessionId: "session-1", termId: "term-1", classId: "class-1" };

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  mocks.capabilities = [
    "comms.outbox.view",
    "comms.parents.send",
    "settings.general.edit",
    "academic.report_cards.publish_final",
    "academic.report_cards.revoke_release",
  ];
  mocks.paginatedQuery.mockReturnValue({
    results: [],
    status: "Exhausted",
    loadMore: mocks.loadMore,
  });
});

afterEach(() => {
  cleanup();
});

describe("Parent Comms & Scheduled Release UI", () => {
  it.each([["none_entered", 0], ["partial", 1]] as const)("keeps %s exam coverage advisory and releases the reviewed lane", async (status, entered) => {
    mocks.release.mockResolvedValue({ releasedAt: 123, eligibleCount: 30, certifiedCount: 30, excludedCount: 0 });
    const switchLane = vi.fn();
    mocks.query.mockImplementation((name: string, args: { releaseKind: string }) => {
      if (!name.endsWith(":getClassReadiness")) return undefined;
      return { rows: [], eligibleCount: 30, certifiedCount: 30, excludedCount: 0, ready: true, reviewKey: args.releaseKind,
        examCoverageSummary: args.releaseKind === "midterm_ca" ? null : { status, totalStudents: 30, totalExams: 30, examsEnteredCount: entered, examsBlankCount: 30 - entered,
          subjects: [{ subjectId: "math", subjectName: "Mathematics", totalStudents: 30, examsEnteredCount: entered, examsBlankCount: 30 - entered, status }] } };
    });
    const context = { school: "School", session: "2026", term: "First term", klass: "Year 1", canRelease: true, canExclude: false, canSendParentEmails: false };
    const view = render(<ClassReleasePanel key="full" schoolId={schoolId} selection={selection} context={context} releaseKind="full_term" onSwitchToMidterm={switchLane} />);
    expect(screen.getByText(`Mathematics: ${entered} of 30 entered, ${30 - entered} blank`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Score Entry" })).toHaveAttribute("href", expect.stringContaining("/assessments/results/entry?"));
    fireEvent.click(screen.getByRole("button", { name: "Switch to Midterm / CA Report" }));
    expect(switchLane).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Review release" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /includes blank exam scores/ }));
    fireEvent.click(screen.getByRole("button", { name: "Release class results" }));
    await waitFor(() => expect(mocks.release).toHaveBeenCalledWith(expect.objectContaining({ releaseKind: "full_term", acknowledgeIncompleteExams: true, reviewedKey: "full_term" })));
    view.rerender(<ClassReleasePanel key="midterm" schoolId={schoolId} selection={selection} context={context} releaseKind="midterm_ca" />);
    expect(screen.queryByText(/Mathematics:/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review release" }));
    // First Bell (#405) shows the lane label in the release review dialog instead of a panel header.
    expect(screen.getByText(/Midterm \/ CA Progress Report \(Excludes Final Exam\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Release class results" }));
    await waitFor(() => expect(mocks.release).toHaveBeenLastCalledWith(expect.objectContaining({ releaseKind: "midterm_ca", reviewedKey: "midterm_ca" })));
    expect(mocks.release.mock.lastCall?.[0]).not.toHaveProperty("acknowledgeIncompleteExams");
  });
  it("supports cooldown scheduling, live parent email preview, and settings link in ClassReleasePanel", async () => {
    mocks.release.mockResolvedValue({ status: "scheduled", scheduledFor: Date.now() + 600_000 });
    mocks.query.mockImplementation((name: string) => {
      if (name.endsWith(":getClassReadiness")) {
        return {
          released: null,
          activePublication: null,
          latestBlockedScheduledRelease: null,
          latestRevokedRelease: null,
          canRevokeRelease: true,
          eligibleCount: 2,
          certifiedCount: 2,
          excludedCount: 0,
          ready: true,
          reviewKey: "rev-key-1",
          rows: [
            { studentId: "s1", name: "Ada Obi", admissionNumber: "ADM-1", status: "certified", reason: null, reasonCode: null, canExclude: false, approvedBy: null },
            { studentId: "s2", name: "Tunde Ade", admissionNumber: "ADM-2", status: "certified", reason: null, reasonCode: null, canExclude: false, approvedBy: null },
          ],
        };
      }
      if (name.endsWith(":previewParentEmailAudience")) {
        return {
          deliverableGuardianCount: 3,
          uniqueEmailCount: 2,
          studentsWithoutEmail: [{ studentId: "s2", name: "Tunde Ade", admissionNumber: "ADM-2" }],
          remainingDailyQuota: 1,
          dailyQuotaLimit: 100,
          willExceedDailyQuota: true,
          replyToEmail: "office@olive.edu",
          senderDisplayName: "Olive Blessed School",
          configuredFromEmail: "notices@melo.school",
          emailConfigured: true,
        };
      }
      return undefined;
    });

    render(
      <ClassReleasePanel
        schoolId={schoolId}
        selection={selection}
        context={{
          school: "Olive Blessed School",
          session: "2026/2027",
          term: "First Term",
          klass: "JSS 1",
          canRelease: true,
          canExclude: true,
          schoolTimezone: "Africa/Lagos",
          defaultReleaseTime: "08:00",
          canRevokeRelease: true,
          canSendParentEmails: true,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Review release" }));
    expect(screen.getByText(/2 parent emails across 3 guardians/)).toBeInTheDocument();
    expect(screen.getByText(/1 student has no linked parent email/)).toBeInTheDocument();
    expect(screen.getByText(/Daily email quota warning/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Configure email & timezone settings" })).toHaveAttribute(
      "href",
      "/admin/settings#communications",
    );

    fireEvent.click(screen.getByRole("button", { name: /In 10 minutes/ }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Schedule 10-min release" }));

    await waitFor(() =>
      expect(mocks.release).toHaveBeenCalledWith(
        expect.objectContaining({
          schoolId,
          reviewedKey: "rev-key-1",
          mode: "cooldown",
          notifyParents: true,
        }),
      ),
    );
  });

  it("allows cancelling a scheduled release and recalling a published release", async () => {
    mocks.cancelScheduled.mockResolvedValue(null);
    mocks.revokeRelease.mockResolvedValue(null);

    mocks.query.mockReturnValue({
      released: null,
      activePublication: {
        _id: "pub-1",
        status: "scheduled",
        scheduledFor: Date.parse("2026-09-12T07:00:00Z"),
        releasedAt: Date.parse("2026-09-12T07:00:00Z"),
        cooldownEndsAt: Date.parse("2026-09-12T07:00:00Z"),
        notifyParentsOnRelease: true,
      },
      latestBlockedScheduledRelease: null,
      latestRevokedRelease: null,
      canRevokeRelease: true,
      eligibleCount: 2,
      certifiedCount: 2,
      excludedCount: 0,
      ready: false,
      reviewKey: null,
      rows: [],
    });

    const { rerender } = render(
      <ClassReleasePanel
        schoolId={schoolId}
        selection={selection}
        context={{
          school: "Olive Blessed School",
          session: "2026/2027",
          term: "First Term",
          klass: "JSS 1",
          canRelease: false,
          canCancelScheduled: true,
          releasesPaused: true,
          canExclude: true,
          canRevokeRelease: true,
        }}
      />,
    );

    expect(screen.getByText("Scheduled for release")).toBeInTheDocument();
    // Cancel scheduled release stays available even while new releases are paused.
    fireEvent.click(screen.getByRole("button", { name: "Cancel scheduled release" }));
    await waitFor(() => expect(mocks.cancelScheduled).toHaveBeenCalledTimes(1));

    // Switch to released state and recall
    mocks.query.mockReturnValue({
      released: {
        releasedAt: Date.parse("2026-09-12T07:00:00Z"),
        releasedByName: "Principal Ada",
        eligibleCount: 2,
        certifiedCount: 2,
        excludedCount: 0,
      },
      activePublication: { _id: "pub-2", status: "released" },
      canRevokeRelease: true,
      eligibleCount: 2,
      certifiedCount: 2,
      excludedCount: 0,
      ready: false,
      reviewKey: null,
      rows: [],
    });

    rerender(
      <ClassReleasePanel
        key="released-view"
        schoolId={schoolId}
        selection={selection}
        context={{
          school: "Olive Blessed School",
          session: "2026/2027",
          term: "First Term",
          klass: "JSS 1",
          canRelease: true,
          canExclude: true,
          canRevokeRelease: true,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Recall / revoke release" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Reason for recalling this release"), {
      target: { value: "Found grading scale error affecting Mathematics totals" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm recall" }));

    await waitFor(() =>
      expect(mocks.revokeRelease).toHaveBeenCalledWith(
        expect.objectContaining({
          schoolId,
          reason: "Found grading scale error affecting Mathematics totals",
        }),
      ),
    );
  });

  it("renders CommunicationsSettingsCard with live sender preview, empty Reply-To warning, and saves updates", async () => {
    mocks.updateCommsSettings.mockResolvedValue(null);
    mocks.query.mockReturnValue({
      schoolId,
      schoolName: "Olive Blessed School",
      timezone: "Africa/Lagos",
      defaultReleaseTime: "08:00",
      commsSenderDisplayName: undefined,
      contactEmail: undefined,
      configuredFromEmail: "notices@melo.school",
      configuredFromDomain: "melo.school",
      emailConfigured: true,
      effectiveFromPreview: "Olive Blessed School <notices@melo.school>",
      effectiveReplyTo: null,
    });

    render(<CommunicationsSettingsCard schoolId={schoolId} canEdit={true} />);

    expect(screen.getByText(/No Reply-To email is set/)).toBeInTheDocument();
    expect(screen.getByText(/Olive Blessed School <notices@melo.school>/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Reply-To contact email"), {
      target: { value: "info@olive.edu" },
    });
    fireEvent.change(screen.getByLabelText("Default result release time"), {
      target: { value: "09:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save communications settings" }));

    await waitFor(() =>
      expect(mocks.updateCommsSettings).toHaveBeenCalledWith({
        schoolId,
        timezone: "Africa/Lagos",
        defaultReleaseTime: "09:30",
        commsSenderDisplayName: "",
        contactEmail: "info@olive.edu",
      }),
    );
  });

  it("shows teaser-only calendar event preview without event title and submits parentNotification", async () => {
    const onProvision = vi.fn().mockResolvedValue(undefined);
    mocks.query.mockReturnValue({
      deliverableGuardianCount: 12,
      uniqueEmailCount: 10,
      studentsWithoutEmail: [],
      remainingDailyQuota: 95,
      dailyQuotaLimit: 100,
      willExceedDailyQuota: false,
      replyToEmail: "info@olive.edu",
      senderDisplayName: "Olive Blessed School",
      configuredFromEmail: "notices@melo.school",
      emailConfigured: true,
    });

    render(
      <EventCreationForm
        schoolId={schoolId}
        schoolName="Olive Blessed School"
        timezone="Africa/Lagos"
        canSendParentEmails={true}
        onProvision={onProvision}
        isSubmitting={false}
      />,
    );

    const titleInput = screen.getAllByRole("textbox")[0];
    fireEvent.change(titleInput, { target: { value: "Confidential Board Review" } });
    const dateInputs = document.querySelectorAll('input[type="datetime-local"]');
    fireEvent.change(dateInputs[0], { target: { value: "2026-10-15T09:00" } });
    fireEvent.change(dateInputs[1], { target: { value: "2026-10-15T11:00" } });

    fireEvent.click(screen.getByLabelText(/Notify parents by email/));
    expect(screen.getByText(/10 parent emails across 12 guardians/)).toBeInTheDocument();
    expect(
      screen.getByText(/There is a new event on the Olive Blessed School school calendar/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Email preview \(date & time only/).parentElement?.textContent,
    ).not.toContain("Confidential Board Review");

    fireEvent.click(screen.getByRole("button", { name: /Confirm Entry/ }));
    await waitFor(() =>
      expect(onProvision).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Confidential Board Review",
          parentNotification: { enabled: true },
        }),
      ),
    );
  });

  it("keeps archive confirmation available above the mobile event editor", async () => {
    vi.stubGlobal("innerWidth", 390);
    mocks.query.mockImplementation((name: string) => name.endsWith(":listEvents") ? [{
      _id: "event-1", title: "Sports day", description: null, location: null, isAllDay: true,
      startDate: Date.parse("2027-02-01"), endDate: Date.parse("2027-02-02"), createdAt: 1,
    }] : undefined);
    mocks.archiveEvent.mockResolvedValue(null);

    try {
      render(<EventsPage />);
      fireEvent.click(screen.getByRole("button", { name: "Sports day" }));
      const editor = screen.getByRole("dialog", { name: "Edit event" });
      fireEvent.click(within(editor).getByRole("button", { name: "Archive Event" }));
      const confirmation = await screen.findByRole("dialog", { name: "Archive Sports day?" });
      expect(confirmation.tagName).toBe("DIALOG");
      expect(mocks.archiveEvent).not.toHaveBeenCalled();
      fireEvent.click(within(confirmation).getByRole("button", { name: "Archive event" }));
      await waitFor(() => expect(mocks.archiveEvent).toHaveBeenCalledWith({ schoolId: "school-1", eventId: "event-1" }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not show zero campaign totals while history is loading", () => {
    mocks.query.mockReturnValue(undefined);
    render(<CommunicationsPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading campaigns");
    expect(screen.queryByText("Recent campaigns")).not.toBeInTheDocument();
  });

  it("shows a calm empty outbox and explains when test email is unavailable", () => {
    mocks.query.mockImplementation((name: string) => name.endsWith(":listCommsCampaigns") ? [] : undefined);
    const { rerender } = render(<CommunicationsPage />);

    expect(screen.getByRole("heading", { name: "No email campaigns yet" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter campaigns by status" })).not.toBeInTheDocument();
    const totals = within(screen.getByRole("group", { name: "Recent campaign totals" }));
    expect(totals.getAllByText("0")).toHaveLength(4);
    expect(totals.getByText("Accepted by provider").closest("section")).not.toHaveClass("!border-status-success-border");
    expect(totals.getByText("Paused (quota)").closest("section")).not.toHaveClass("border-dashed");
    expect(totals.getByText("Failed deliveries").closest("section")).not.toHaveClass("border-dotted");
    const setup = within(screen.getByRole("region", { name: "Sending setup" }));
    expect(setup.getByText("Checking…")).toBeInTheDocument();

    mocks.query.mockImplementation((name: string) => name.endsWith(":listCommsCampaigns") ? [] : {
      emailConfigured: false, timezone: "Africa/Lagos", defaultReleaseTime: "08:00",
      effectiveFromPreview: null, effectiveReplyTo: null,
    });
    rerender(<CommunicationsPage />);

    expect(setup.getByText("Not configured")).toBeInTheDocument();
    expect(screen.getByText("Test emails are unavailable until sending is configured.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send test email to me" })).toBeDisabled();
  });

  it("filters delivery history by campaign status without changing recent totals", () => {
    const campaigns = ["scheduled", "queued", "sending", "paused_quota", "completed_with_errors", "completed", "cancelled"]
      .map((status) => ({
        _id: status, status, audienceKind: "parents", triggerKind: "calendar_event", subject: `Subject: ${status}`,
        scheduledFor: Date.parse("2026-10-15T08:00:00Z"), totalRecipients: 2, skippedNoEmailCount: 0,
        sentCount: Number(status === "completed" || status === "completed_with_errors"),
        pausedCount: Number(status === "paused_quota"), failedCount: Number(status === "completed_with_errors"),
      }));
    mocks.query.mockImplementation((name: string) => name.endsWith(":listCommsCampaigns") ? campaigns : undefined);
    const { rerender } = render(<CommunicationsPage />);

    const history = within(screen.getByRole("region", { name: "Delivery history" }));
    const filters = within(history.getByRole("group", { name: "Filter campaigns by status" }));
    const totals = within(screen.getByRole("group", { name: "Recent campaign totals" }));
    expect(filters.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(history.getAllByRole("listitem")).toHaveLength(7);
    expect(totals.getByText("Accepted by provider").closest("section")).toHaveClass("!border-status-success-border");
    expect(totals.getByText("Paused (quota)").closest("section")).toHaveClass("border-dashed", "!border-status-warning-border");
    expect(totals.getByText("Failed deliveries").closest("section")).toHaveClass("border-dotted", "!border-status-error-border");

    const cases = [
      ["Active", ["Scheduled", "Queued", "Sending"]],
      ["Paused", ["Paused (quota)"]],
      ["Failed", ["Completed with errors"]],
      ["Completed", ["Completed"]],
    ] as const;
    for (const [filter, statuses] of cases) {
      const button = filters.getByRole("button", { name: filter });
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed", "true");
      const results = within(history.getByRole("list", { name: "Campaigns" }));
      expect(results.getAllByRole("listitem")).toHaveLength(statuses.length);
      for (const status of statuses) expect(results.getByText(status)).toBeInTheDocument();
    }
    expect(totals.getByText("7")).toBeInTheDocument();

    mocks.query.mockImplementation((name: string) => name.endsWith(":listCommsCampaigns") ? campaigns.filter(({ status }) => status !== "completed") : undefined);
    rerender(<CommunicationsPage />);
    expect(history.getByRole("status")).toHaveTextContent("No campaigns match this filter.");
    fireEvent.click(filters.getByRole("button", { name: "All" }));
    expect(history.getByText("Cancelled")).toBeInTheDocument();
    expect(history.getAllByRole("listitem")).toHaveLength(6);
  });

  it("renders Communications Outbox campaigns, paginated recipients modal, cancel, retry, and test email status", async () => {
    mocks.cancelCampaign.mockResolvedValue({ cancelledCount: 1 });
    mocks.retryFailed.mockResolvedValue({ requeuedCount: 0, unconfirmedCount: 1 });
    mocks.sendTestEmail.mockResolvedValue({
      campaignId: "camp-test",
      status: "paused_quota",
      lastErrorCode: "daily_quota_limit",
    });

    mocks.paginatedQuery.mockReturnValue({
      results: [
        {
          _id: "del-1",
          recipientName: "Mrs. Obi",
          recipientEmail: "parent@olive.edu",
          state: "sent",
          sentAt: Date.parse("2026-09-10T08:01:00Z"),
        },
      ],
      status: "CanLoadMore",
      loadMore: mocks.loadMore,
    });

    mocks.query.mockImplementation((name: string) => {
      if (name.endsWith(":getSchoolCommsSettings")) {
        return {
          emailConfigured: true, timezone: "Africa/Lagos", defaultReleaseTime: "08:00",
          effectiveFromPreview: "Olive Blessed School <notices@melo.school>", effectiveReplyTo: "office@olive.edu",
        };
      }
      if (name.endsWith(":listCommsCampaigns")) {
        return [
          {
            _id: "camp-sched",
            audienceKind: "parents",
            triggerKind: "calendar_event",
            status: "scheduled",
            subject: "Olive Blessed School: New event on the school calendar",
            scheduledFor: Date.parse("2026-10-15T08:00:00Z"),
            totalRecipients: 10,
            sentCount: 0,
            failedCount: 0,
            pausedCount: 0,
            skippedNoEmailCount: 1,
          },
          {
            _id: "camp-err",
            audienceKind: "parents",
            triggerKind: "result_release",
            status: "completed_with_errors",
            subject: "Olive Blessed School: Results are available in the Family Portal",
            scheduledFor: Date.parse("2026-09-10T08:00:00Z"),
            totalRecipients: 5,
            sentCount: 4,
            failedCount: 1,
            pausedCount: 0,
            skippedNoEmailCount: 0,
            lastErrorCode: "resend_rejected",
          },
        ];
      }
      return undefined;
    });

    render(<CommunicationsPage />);

    expect(screen.getByRole("heading", { name: "Communications Outbox" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Configure email & timezone settings" })).toHaveAttribute(
      "href",
      "/admin/settings#communications",
    );

    const setup = within(screen.getByRole("region", { name: "Sending setup" }));
    expect(setup.getByText("Ready")).toBeInTheDocument();
    expect(setup.getByText("Olive Blessed School <notices@melo.school>")).toBeInTheDocument();
    expect(setup.getByText("office@olive.edu")).toBeInTheDocument();
    expect(setup.getByText("Africa/Lagos")).toBeInTheDocument();
    expect(setup.getByText("08:00")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Template" })).toHaveValue("test");

    fireEvent.click(screen.getByRole("button", { name: "Send test email to me" }));
    await waitFor(() =>
      expect(mocks.sendTestEmail).toHaveBeenCalledWith({ schoolId, templateKey: "test" }),
    );
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Test email paused for quota",
      expect.any(Object),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(mocks.cancelCampaign).toHaveBeenCalledWith(
        expect.objectContaining({ schoolId, campaignId: "camp-sched" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith("No retry queued", {
      description: "Deliveries with unconfirmed acceptance cannot be retried.",
    }));
    expect(mocks.retryFailed).toHaveBeenCalledWith({ schoolId, campaignId: "camp-err" });
    expect(mocks.toastSuccess).not.toHaveBeenCalledWith("Retry queued", expect.anything());

    fireEvent.click(screen.getAllByRole("button", { name: "View recipients" })[0]);
    expect(screen.getByRole("dialog", { name: "Campaign recipients" })).toBeInTheDocument();
    expect(screen.getByText("parent@olive.edu")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more recipients" }));
    expect(mocks.loadMore).toHaveBeenCalledWith(50);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("loads, validates, saves and resets the school head’s report card title", async () => {
    mocks.capabilities = ["settings.branding.manage"];
    const branding = { schoolId, name: "Olive School", slug: "olive", reportAuthorityTitle: "Principal",
      theme: { primaryColor: "#0f172a", accentColor: "#d97706" } };
    mocks.query.mockImplementation((name: string) => name.endsWith(":getCurrentSchoolBranding") ? branding : undefined);
    mocks.updateProfile.mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(null);
    const view = render(<SchoolSettingsPage />);
    expect(screen.queryByRole("form", { name: "Report sign-off settings" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Report card sign-off" }));
    const form = screen.getByRole("form", { name: "Report sign-off settings" });
    const input = within(form).getByLabelText("School head title on reports");
    const save = within(form).getByRole("button", { name: "Save settings" });
    expect(save).toHaveAttribute("type", "submit");
    expect(input).toHaveValue("Principal");
    fireEvent.change(input, { target: { value: "A" } });
    fireEvent.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent("2 to 60 characters");
    expect(mocks.updateProfile).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Academic Director" } });
    fireEvent.click(save);
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(input).toHaveValue("Academic Director");
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(mocks.updateProfile).toHaveBeenLastCalledWith(expect.objectContaining({ reportAuthorityTitle: "Academic Director", schoolId }));
    fireEvent.click(screen.getByRole("button", { name: "Head Teacher" }));
    fireEvent.click(save);
    await waitFor(() => expect(mocks.updateProfile).toHaveBeenLastCalledWith(expect.objectContaining({ reportAuthorityTitle: "" })));
    await waitFor(() => expect(save).toBeEnabled());
    mocks.capabilities = ["settings.general.edit"];
    view.rerender(<SchoolSettingsPage />);
    expect(input).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Classic Academic/i })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Modern Editorial/i })).toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(mocks.updateProfile.mock.calls).toHaveLength(4));
    expect(mocks.updateProfile.mock.lastCall?.[0]).not.toHaveProperty("reportAuthorityTitle");
    expect(mocks.updateProfile.mock.lastCall?.[0]?.reportCardTemplateId).toBeUndefined();
  });

  it("uploads report images separately and only confirms saves after the server responds", async () => {
    mocks.capabilities = ["settings.general.edit", "settings.branding.manage"];
    const branding = { schoolId, name: "Olive School", slug: "olive", schoolStampUrl: null, headTeacherSignatureUrl: null };
    mocks.query.mockImplementation((name: string) => name.endsWith(":getCurrentSchoolBranding") ? branding : undefined);
    let finishUpload = () => {};
    mocks.saveReportAsset.mockImplementationOnce(() => new Promise<void>(resolve => { finishUpload = resolve; }))
      .mockRejectedValueOnce(new Error("Offline"));
    let finishSave = () => {};
    mocks.updateProfile.mockImplementationOnce(() => new Promise<void>(resolve => { finishSave = resolve; }));
    render(<SchoolSettingsPage />);
    fireEvent.change(screen.getByRole("textbox", { name: "School name" }), { target: { value: "Unsaved school name" } });
    fireEvent.click(screen.getByRole("button", { name: "Report card sign-off" }));
    const form = screen.getByRole("form", { name: "Report sign-off settings" });
    const images = screen.getByRole("region", { name: "Report images" });
    const stamp = within(images).getByLabelText("Upload stamp");
    const signature = within(images).getByLabelText("Upload signature");
    expect(form).not.toContainElement(stamp);
    expect(stamp).toHaveAccessibleDescription(/don’t need to click Save settings/);
    const file = Object.assign(new File(["test"], "report-image.png", { type: "image/png" }), {
      arrayBuffer: async () => new ArrayBuffer(4),
    });
    fireEvent.change(stamp, { target: { files: [file] } });
    expect(within(images).getByText("Uploading stamp…")).toBeVisible();
    expect(within(images).queryByText("School stamp uploaded.")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.saveReportAsset).toHaveBeenCalledWith(expect.objectContaining({ schoolId, assetKind: "school_stamp", fileName: file.name })));
    expect(mocks.updateProfile).not.toHaveBeenCalled();
    finishUpload();
    expect(await within(images).findByText("School stamp uploaded.")).toBeVisible();
    fireEvent.change(signature, { target: { files: [file] } });
    expect(await within(images).findByRole("alert")).toHaveTextContent("Could not upload the signature");
    expect(mocks.saveReportAsset).toHaveBeenLastCalledWith(expect.objectContaining({ assetKind: "head_teacher_signature" }));

    fireEvent.change(within(form).getByLabelText("School head title on reports"), { target: { value: "Principal" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save settings" }));
    expect(within(form).getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(mocks.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ name: branding.name, reportAuthorityTitle: "Principal", theme: undefined }));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    finishSave();
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Report sign-off settings saved"));
    expect(mocks.saveReportAsset).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "School details" }));
    expect(screen.getByRole("textbox", { name: "School name" })).toHaveValue("Unsaved school name");
  });

  it("hides CommunicationsSettingsCard for branding-only users and rejects nonexistent DST wall-clock times", () => {
    mocks.capabilities = ["settings.branding.manage"];
    mocks.query.mockImplementation((name: string) => {
      if (name.endsWith(":getCurrentSchoolBranding")) {
        return {
          schoolId,
          name: "Olive Blessed School",
          slug: "olive",
          logoUrl: null,
          headTeacherSignatureUrl: null,
          schoolStampUrl: null,
          theme: { primaryColor: "#0f172a", accentColor: "#d97706" },
          timezone: "Africa/Lagos",
          defaultReleaseTime: "08:00",
          features: { familyPortal: true, billing: false, knowledgeLibrary: false },
        };
      }
      if (name.endsWith(":getSchoolCommsSettings")) {
        throw new Error("Should not query comms settings for branding-only user");
      }
      return undefined;
    });

    render(<SchoolSettingsPage />);
    expect(screen.queryByRole("heading", { name: /Communications & Email/i })).not.toBeInTheDocument();
    expect(parseWallClockInTimezone("2027-03-14T02:30", "America/New_York")).toBeNull();
  });
});
