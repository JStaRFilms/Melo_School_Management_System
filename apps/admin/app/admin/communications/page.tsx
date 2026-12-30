"use client";

import { useState } from "react";
import Link from "next/link";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  AlertTriangle,
  Eye,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  Settings,
  X,
} from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { hasEffectiveCapability } from "@school/shared";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { MetricCard, PageHeader, StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass, type StatusBadgeProps, type UiStatusTone } from "@school/ui";
import { isConvexConfigured } from "@/convex-runtime";
import { formatDateTimeInTimezone } from "@/commsSchedule";

type TemplateKey = "result_release" | "result_amendment" | "calendar_event" | "test";

const TRIGGER_LABELS: Record<string, string> = {
  result_release: "Result release",
  result_amendment: "Report amendment",
  calendar_event: "Calendar event",
  new_bill: "New school bill",
  bill_cancelled: "Bill cancellation",
  fee_reminder: "Outstanding-fee reminder",
  required_contribution: "Required contribution",
  optional_contribution: "Optional contribution",
  broadcast: "Broadcast",
  test: "Test email",
};

const CAMPAIGN_FILTERS = ["All", "Active", "Paused", "Failed", "Completed"] as const;
type CampaignFilter = (typeof CAMPAIGN_FILTERS)[number];

const CAMPAIGN_STATUSES: Record<
  Doc<"commsCampaigns">["status"],
  { filter: CampaignFilter; badge: StatusBadgeProps }
> = {
  scheduled: { filter: "Active", badge: { label: "Scheduled", tone: "info" } },
  queued: { filter: "Active", badge: { label: "Queued", tone: "neutral" } },
  sending: { filter: "Active", badge: { label: "Sending", tone: "info" } },
  paused_quota: { filter: "Paused", badge: { label: "Paused (quota)", tone: "warning", borderStyle: "dashed" } },
  completed: { filter: "Completed", badge: { label: "Completed", tone: "success" } },
  completed_with_errors: { filter: "Failed", badge: { label: "Completed with errors", tone: "error", borderStyle: "dotted" } },
  cancelled: { filter: "All", badge: { label: "Cancelled", tone: "neutral" } },
};

const DELIVERY_STATE_TONES: Record<string, UiStatusTone> = {
  pending: "neutral",
  sending: "info",
  sent: "success",
  paused_quota: "warning",
  failed: "error",
  cancelled: "neutral",
};

function CampaignRecipientsModal({
  schoolId,
  campaignId,
  subject,
  billingNotice,
  timezone,
  onClose,
}: {
  schoolId: Id<"schools">;
  campaignId: Id<"commsCampaigns">;
  subject: string;
  billingNotice: boolean;
  timezone: string;
  onClose: () => void;
}) {
  const {
    results: deliveries,
    status: deliveriesStatus,
    loadMore,
  } = usePaginatedQuery(
    api.functions.academic.comms.listCommsCampaignDeliveries,
    isConvexConfigured() ? { schoolId, campaignId } : "skip",
    { initialNumItems: 50 },
  );

  return (
    <WorkspaceDialog title="Campaign recipients" description={subject} onClose={onClose} placement="right" wide>
          {deliveriesStatus === "LoadingFirstPage" ? (
            <p role="status" className="py-8 text-center text-sm text-ui-fg-muted">
              Loading recipient deliveries...
            </p>
          ) : deliveries.length === 0 ? (
            <p className="py-8 text-center text-sm text-ui-fg-muted">
              No deliverable parent email addresses were queued for this campaign.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-ui-border">
                {deliveries.map((row) => (
                  <li
                    key={row._id}
                    className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ui-fg">
                        {row.recipientName}
                      </p>
                      <p className="truncate font-mono text-xs text-ui-fg-muted">
                        {row.recipientEmail}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={DELIVERY_STATE_TONES[row.state] ?? "neutral"}
                        label={billingNotice && row.lastErrorCode === "provider_unconfirmed" ? "Acceptance unconfirmed"
                          : billingNotice && row.state === "sent" ? "Accepted by provider" : row.state.replaceAll("_", " ")} />
                      {row.sentAt && (
                        <span className="text-[11px] text-ui-fg-muted">
                          {formatDateTimeInTimezone(row.sentAt, timezone)}
                        </span>
                      )}
                      {row.lastErrorCode && !billingNotice && (
                        <span className="rounded-md bg-status-error-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-error-fg">
                          {row.lastErrorCode}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {deliveriesStatus === "CanLoadMore" && (
                <div className="pt-4 text-center">
                  <button
                    type="button"
                    onClick={() => loadMore(50)}
                    className="inline-flex min-h-9 items-center justify-center rounded-xl border border-ui-border bg-ui-surface px-4 py-1.5 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle"
                  >
                    Load more recipients
                  </button>
                </div>
              )}
              {deliveriesStatus === "LoadingMore" && (
                <p role="status" className="pt-3 text-center text-xs text-ui-fg-muted">
                  Loading more recipients...
                </p>
              )}
            </>
          )}
    </WorkspaceDialog>
  );
}

function CommunicationsOutbox({
  schoolId,
  canSendParents,
}: {
  schoolId: Id<"schools">;
  canSendParents: boolean;
}) {
  const campaigns = useQuery(
    api.functions.academic.comms.listCommsCampaigns,
    isConvexConfigured() ? { schoolId } : "skip",
  );
  const commsSettings = useQuery(
    api.functions.academic.schoolBranding.getSchoolCommsSettings,
    isConvexConfigured() ? { schoolId } : "skip",
  );
  const cancelCampaign = useMutation(api.functions.academic.comms.cancelCommsCampaign);
  const retryFailed = useMutation(api.functions.academic.comms.retryFailedCommsDeliveries);
  const sendTestEmail = useAction(api.functions.academic.comms.sendTestNotificationEmail);

  const [selectedCampaign, setSelectedCampaign] = useState<{
    id: Id<"commsCampaigns">;
    subject: string;
    billingNotice: boolean;
  } | null>(null);
  const [campaignFilter, setCampaignFilter] = useState<CampaignFilter>("All");
  const [testTemplate, setTestTemplate] = useState<TemplateKey>("test");
  const [sendingTest, setSendingTest] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const timezone = commsSettings?.timezone ?? "Africa/Lagos";
  const emailUnavailable = commsSettings?.emailConfigured === false;
  const filteredCampaigns = (campaigns ?? []).filter(
    (campaign) => campaignFilter === "All" || CAMPAIGN_STATUSES[campaign.status].filter === campaignFilter,
  );

  const totals = (campaigns ?? []).reduce(
    (acc, row) => ({
      campaigns: acc.campaigns + 1,
      sent: acc.sent + row.sentCount,
      paused: acc.paused + row.pausedCount,
      failed: acc.failed + row.failedCount,
    }),
    { campaigns: 0, sent: 0, paused: 0, failed: 0 },
  );

  const handleSendTest = async () => {
    setSendingTest(true);
    try {
      const result = await sendTestEmail({ schoolId, templateKey: testTemplate });
      if (result.status === "completed") {
        appToast.success("Test email sent", {
          description: "A [TEST] copy was dispatched strictly to your own account email.",
        });
      } else if (result.status === "paused_quota") {
        appToast.warning("Test email paused for quota", {
          description: "The sending limit was reached. Check Delivery history for updates.",
        });
      } else if (result.status === "completed_with_errors") {
        appToast.error("Test email failed", {
          description: result.lastErrorCode
            ? `Provider reported ${result.lastErrorCode}. Check the outbox row for details.`
            : "The test delivery failed. Check the outbox row for details.",
        });
      } else {
        appToast.success("Test email queued", {
          description: "Check Delivery history for updates.",
        });
      }
    } catch (error) {
      appToast.error("Could not send test email", {
        description: getErrorMessage(error, "Verify email configuration and try again."),
      });
    } finally {
      setSendingTest(false);
    }
  };

  const handleCancel = async (campaignId: Id<"commsCampaigns">) => {
    setBusyId(campaignId);
    try {
      await cancelCampaign({
        schoolId,
        campaignId,
        reason: "Cancelled from Communications Outbox",
      });
      appToast.success("Campaign cancelled", {
        description: "Unsent and paused parent deliveries have been stopped.",
      });
    } catch (error) {
      appToast.error("Could not cancel campaign", {
        description: getErrorMessage(error, "This campaign could not be cancelled."),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (campaignId: Id<"commsCampaigns">) => {
    setBusyId(campaignId);
    try {
      const result = await retryFailed({ schoolId, campaignId });
      if (result.requeuedCount > 0) {
        appToast.success("Retry queued", { description: `Re-queued ${result.requeuedCount} failed ${result.requeuedCount === 1 ? "delivery" : "deliveries"}.` });
      } else {
        appToast.info("No retry queued", { description: result.unconfirmedCount > 0
          ? "Deliveries with unconfirmed acceptance cannot be retried." : "No deliveries were eligible for retry." });
      }
    } catch (error) {
      appToast.error("Could not retry deliveries", {
        description: getErrorMessage(error, "Retry failed."),
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <main className={workspaceContentClass}>
        <PageHeader
          tone="first-bell"
          className="sm:flex-wrap sm:items-center"
          eyebrow="Operations / Communications"
          title="Communications Outbox"
          description="Track parent emails for results, report changes, school events and billing notices."
          actions={
            <Link href="/admin/settings#communications" className={workspaceControlClass}>
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
              Configure email &amp; timezone settings
            </Link>
          }
        />

        {campaigns !== undefined && (
          <div role="group" aria-label="Recent campaign totals" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <MetricCard compact label="Recent campaigns" value={String(totals.campaigns)} />
            <MetricCard compact label="Accepted by provider" value={String(totals.sent)} className={totals.sent > 0 ? "!border-status-success-border" : undefined} />
            <MetricCard compact label="Paused (quota)" value={String(totals.paused)} className={totals.paused > 0 ? "border-dashed !border-status-warning-border" : undefined} />
            <MetricCard compact label="Failed deliveries" value={String(totals.failed)} className={totals.failed > 0 ? "border-dotted !border-status-error-border" : undefined} />
          </div>
        )}

        <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <WorkspacePanel compact title="Delivery history" description="Latest 50 campaigns">
            <div className="border-t border-ui-border">
              {campaigns === undefined ? (
                <p role="status" className="p-8 text-center text-sm text-ui-fg-muted">
                  Loading campaigns...
                </p>
              ) : campaigns.length === 0 ? (
                <div className="mx-auto max-w-md px-4 py-8 text-center sm:py-10">
                  <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-ui-border bg-ui-surface-subtle">
                    <Mail className="h-5 w-5 text-ui-fg-muted" aria-hidden="true" />
                  </div>
                  <h3 className="text-sm font-extrabold text-ui-fg">No email campaigns yet</h3>
                  <p className="mt-1 text-sm text-ui-fg-muted">
                    Emails about results, report changes, school events and billing will appear here.
                  </p>
                  <p className="mt-3 text-xs text-ui-fg-muted">
                    Scheduled campaigns appear before they’re sent.
                  </p>
                </div>
              ) : (
                <>
                  <div role="group" aria-label="Filter campaigns by status" className="flex flex-wrap gap-1.5 px-3 py-2.5 sm:px-4">
                    {CAMPAIGN_FILTERS.map((filter) => (
                      <button
                        key={filter}
                        type="button"
                        aria-pressed={campaignFilter === filter}
                        className={campaignFilter === filter ? workspacePrimaryClass : workspaceControlClass}
                        onClick={() => setCampaignFilter(filter)}
                      >
                        {filter}
                      </button>
                    ))}
                  </div>
                  {filteredCampaigns.length === 0 ? (
                    <p role="status" className="border-t border-ui-border px-4 py-8 text-center text-sm text-ui-fg-muted">
                      No campaigns match this filter.
                    </p>
                  ) : (
                    <ul role="list" aria-label="Campaigns" className="divide-y divide-ui-border border-t border-ui-border">
                      {filteredCampaigns.map((campaign) => {
                        const canCancel =
                          canSendParents &&
                          campaign.audienceKind === "parents" &&
                          ["scheduled", "queued", "paused_quota"].includes(campaign.status);
                        const billingNotice = campaign.triggerKind === "new_bill" || campaign.triggerKind === "fee_reminder" || campaign.triggerKind === "bill_cancelled" ||
                          campaign.triggerKind === "required_contribution" || campaign.triggerKind === "optional_contribution";
                        const canRetry =
                          canSendParents &&
                          campaign.audienceKind === "parents" && !billingNotice &&
                          campaign.status === "completed_with_errors";
                        const isBusy = busyId === campaign._id;

                        return (
                          <li key={campaign._id} className="grid grid-cols-2 items-start gap-x-3 gap-y-2 px-3 py-3 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-4 sm:px-4">
                            <div className="col-span-2 min-w-0 sm:col-span-1">
                              <p className="text-sm font-extrabold text-ui-fg">
                                {TRIGGER_LABELS[campaign.triggerKind] ?? campaign.triggerKind}
                              </p>
                              <p className="mt-0.5 break-words text-xs text-ui-fg-muted">
                                {campaign.subject}
                              </p>
                              {campaign.lastErrorCode && (
                                <p className="mt-1 inline-flex max-w-full items-center gap-1 break-all rounded-md bg-status-error-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-error-fg">
                                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>{campaign.lastErrorCode}</span>
                                </p>
                              )}
                            </div>
                            <div className="min-w-0">
                              <StatusBadge {...CAMPAIGN_STATUSES[campaign.status].badge} className="!whitespace-normal" />
                              <p className="mt-1 text-xs text-ui-fg-muted">
                                Scheduled {formatDateTimeInTimezone(campaign.scheduledFor, timezone)}
                              </p>
                              {campaign.status === "paused_quota" && campaign.pauseResumeAt && (
                                <p className="mt-1 text-xs text-status-warning-fg">
                                  Auto-resumes {formatDateTimeInTimezone(campaign.pauseResumeAt, timezone)}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-x-2 gap-y-1 pt-1 text-xs tabular-nums text-ui-fg-muted">
                              <span className={campaign.sentCount > 0 ? "font-semibold text-status-success-fg" : undefined}>
                                {campaign.sentCount}/{campaign.totalRecipients} {billingNotice ? "accepted by provider" : "sent"}
                              </span>
                              {campaign.pausedCount > 0 && (
                                <span className="font-semibold text-status-warning-fg">{campaign.pausedCount} paused</span>
                              )}
                              {campaign.failedCount > 0 && (
                                <span className="font-semibold text-status-error-fg">{campaign.failedCount} failed</span>
                              )}
                              {!!campaign.billingSkippedCount && <span>{campaign.billingSkippedCount} skipped</span>}
                              {campaign.skippedNoEmailCount > 0 && (
                                <span>{campaign.skippedNoEmailCount} skipped (no email)</span>
                              )}
                            </div>

                            <div className="col-span-full flex flex-wrap gap-1.5 sm:justify-end">
                              <button
                                type="button"
                                onClick={() => setSelectedCampaign({ id: campaign._id, subject: campaign.subject, billingNotice })}
                                className={`${workspaceControlClass} sm:min-h-8`}
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                View recipients
                              </button>
                              {canRetry && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRetry(campaign._id)}
                                  className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1 text-xs font-semibold text-status-warning-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-warning-fg disabled:opacity-50 sm:min-h-8"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                  Retry failed
                                </button>
                              )}
                              {canCancel && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleCancel(campaign._id)}
                                  className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-status-error-border bg-status-error-bg px-2.5 py-1 text-xs font-semibold text-status-error-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-error-fg disabled:opacity-50 sm:min-h-8"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                  Cancel
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          </WorkspacePanel>

          <div className="grid min-w-0 gap-3.5">
            <WorkspacePanel
              compact
              title="Sending setup"
              action={emailUnavailable ? (
                <StatusBadge label="Not configured" tone="warning" borderStyle="dashed" />
              ) : commsSettings?.emailConfigured ? (
                <StatusBadge label="Ready" tone="success" />
              ) : (
                <StatusBadge label="Checking…" tone="neutral" />
              )}
            >
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 border-t border-ui-border p-3.5 text-xs leading-4 text-ui-fg-muted">
                <dt>From</dt>
                <dd className="min-h-8 break-words font-semibold text-ui-fg">{commsSettings?.effectiveFromPreview ?? (commsSettings ? "Not set" : "—")}</dd>
                <dt>Reply-to</dt>
                <dd className="break-words font-semibold text-ui-fg">{commsSettings?.effectiveReplyTo ?? (commsSettings ? "Not set" : "—")}</dd>
                <dt>Timezone</dt>
                <dd className="break-words font-semibold text-ui-fg">{commsSettings?.timezone ?? "—"}</dd>
                <dt>Default release time</dt>
                <dd className="font-semibold text-ui-fg">{commsSettings?.defaultReleaseTime ?? "—"}</dd>
              </dl>
            </WorkspacePanel>

            {canSendParents && (
              <WorkspacePanel compact title="Test email">
                <div className="space-y-3 border-t border-ui-border p-3.5">
                  <p className="text-sm text-ui-fg-muted">
                    {emailUnavailable ? "Test emails are unavailable until sending is configured." : "Send a test to your account email. Parents won’t receive it."}
                  </p>
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-ui-fg" htmlFor="test-email-template">
                      Template
                    </label>
                    <select
                      id="test-email-template"
                      value={testTemplate}
                      onChange={(e) => setTestTemplate(e.target.value as TemplateKey)}
                      disabled={sendingTest || emailUnavailable}
                      className={workspaceInputClass}
                    >
                      <option value="test">General portal preview</option>
                      <option value="result_release">Result release notice</option>
                      <option value="result_amendment">Report amendment notice</option>
                      <option value="calendar_event">Calendar event teaser</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleSendTest}
                      disabled={sendingTest || emailUnavailable}
                      className={`${workspacePrimaryClass} w-full`}
                    >
                      {sendingTest ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Sending...</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Send test email to me</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </WorkspacePanel>
            )}
          </div>
        </div>
      </main>

      {selectedCampaign && (
        <CampaignRecipientsModal
          schoolId={schoolId}
          campaignId={selectedCampaign.id}
          subject={selectedCampaign.subject}
          billingNotice={selectedCampaign.billingNotice}
          timezone={timezone}
          onClose={() => setSelectedCampaign(null)}
        />
      )}
    </>
  );
}

export default function CommunicationsPage() {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : null;

  if (!schoolId) {
    return (
      <main className={workspaceContentClass}>
        <p role="status" className="text-sm text-ui-fg-muted">
          Loading communications outbox...
        </p>
      </main>
    );
  }

  return (
    <CommunicationsOutbox
      key={schoolId}
      schoolId={schoolId}
      canSendParents={hasEffectiveCapability(workspaceAccess, "comms.parents.send")}
    />
  );
}
