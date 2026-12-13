"use client";

import { useState } from "react";
import Link from "next/link";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  Mail,
  PauseCircle,
  RefreshCw,
  Send,
  Settings,
  X,
  XCircle,
} from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { hasEffectiveCapability } from "@school/shared";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { useAuth } from "@/AuthProvider";
import { MetricCard, PageHeader, StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass, type UiStatusTone } from "@school/ui";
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

const STATUS_BADGES: Record<
  string,
  { label: string; className: string }
> = {
  scheduled: {
    label: "Scheduled",
    className: "bg-ui-surface-subtle text-ui-accent-fg border-ui-border",
  },
  queued: {
    label: "Queued",
    className: "bg-ui-surface-subtle text-ui-fg border-ui-border",
  },
  sending: {
    label: "Sending",
    className: "bg-status-info-bg text-status-info-fg border-status-info-border",
  },
  paused_quota: {
    label: "Paused (quota)",
    className: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
  },
  completed: {
    label: "Completed",
    className: "bg-status-success-bg text-status-success-fg border-status-success-border",
  },
  completed_with_errors: {
    label: "Completed with errors",
    className: "bg-status-error-bg text-status-error-fg border-status-error-border",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-ui-surface-subtle text-ui-fg-muted border-ui-border",
  },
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
  const [testTemplate, setTestTemplate] = useState<TemplateKey>("test");
  const [sendingTest, setSendingTest] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const timezone = commsSettings?.timezone ?? "Africa/Lagos";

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
          description: "Daily quota or rate limit was reached. Check its status in the outbox below.",
        });
      } else if (result.status === "completed_with_errors") {
        appToast.error("Test email failed", {
          description: result.lastErrorCode
            ? `Provider reported ${result.lastErrorCode}. Check the outbox row for details.`
            : "The test delivery failed. Check the outbox row for details.",
        });
      } else {
        appToast.success("Test email queued", {
          description: "Check its delivery status in the outbox below.",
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
    <div className="min-h-full bg-ui-bg">
      <main className={workspaceContentClass}>
        <PageHeader tone="first-bell" eyebrow="Operations / Communications" title="Communications Outbox"
          description={`Track parent email for results, report changes and school events. Times are shown in ${timezone}.`}
          actions={<Link href="/admin/settings#communications" className={workspaceControlClass}>
            <Settings className="h-4 w-4" aria-hidden="true" />
            Configure email &amp; timezone settings
          </Link>} />

        {campaigns !== undefined && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" aria-label="Recent campaign totals">
            <MetricCard compact label="Recent campaigns" value={String(totals.campaigns)} />
            <MetricCard compact label="Accepted by provider" value={String(totals.sent)} className="border-status-success-border" />
            <MetricCard compact label="Paused (quota)" value={String(totals.paused)} className="border-dashed border-status-warning-border" />
            <MetricCard compact label="Failed deliveries" value={String(totals.failed)} className="border-dotted border-status-error-border" />
          </div>
        )}

        <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
        {/* Campaigns Table */}
        <WorkspacePanel compact title="Delivery history" description="Latest 50 campaigns">
          <div className="min-w-0 border-t border-ui-border">
          {campaigns === undefined ? (
            <p role="status" className="p-8 text-center text-sm text-ui-fg-muted">
              Loading campaigns...
            </p>
          ) : campaigns.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Mail className="mx-auto h-7 w-7 text-ui-fg-muted" aria-hidden="true" />
              <p className="text-sm font-semibold text-ui-fg">
                No email campaigns yet
              </p>
              <p className="text-xs text-ui-fg-muted">
                Parent notifications from result releases, report amendments, and calendar events
                will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-ui-border text-left text-sm">
                <thead className="bg-ui-surface-subtle text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                  <tr>
                    <th className="px-5 py-3">Campaign</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Scheduled / Sent</th>
                    <th className="px-4 py-3">Delivery counts</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ui-border">
                  {campaigns.map((campaign) => {
                    const badge = STATUS_BADGES[campaign.status] ?? {
                      label: campaign.status,
                      className: "bg-ui-surface-subtle text-ui-fg border-ui-border",
                    };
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
                      <tr key={campaign._id} className="hover:bg-ui-surface-subtle">
                        <td className="px-5 py-3.5 align-top">
                          <p className="font-semibold text-ui-fg">
                            {TRIGGER_LABELS[campaign.triggerKind] ?? campaign.triggerKind}
                          </p>
                          <p className="mt-0.5 text-xs text-ui-fg-muted line-clamp-1">
                            {campaign.subject}
                          </p>
                          {campaign.lastErrorCode && (
                            <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-status-error-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-error-fg">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              {campaign.lastErrorCode}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.className}`}
                          >
                            {campaign.status === "completed" && (
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            )}
                            {campaign.status === "paused_quota" && (
                              <PauseCircle className="h-3 w-3" aria-hidden="true" />
                            )}
                            {campaign.status === "scheduled" && (
                              <Clock className="h-3 w-3" aria-hidden="true" />
                            )}
                            {campaign.status === "cancelled" && (
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>{badge.label}</span>
                          </span>
                          {campaign.status === "paused_quota" && campaign.pauseResumeAt && (
                            <p className="mt-1 text-[11px] text-status-warning-fg">
                              Auto-resumes {formatDateTimeInTimezone(campaign.pauseResumeAt, timezone)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-ui-fg-muted whitespace-nowrap">
                          {formatDateTimeInTimezone(campaign.scheduledFor, timezone)}
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-ui-fg">
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            <span className="font-semibold text-status-success-fg">
                              {campaign.sentCount}/{campaign.totalRecipients} {billingNotice ? "accepted by provider" : "sent"}
                            </span>
                            {campaign.pausedCount > 0 && (
                              <span className="font-semibold text-status-warning-fg">
                                {campaign.pausedCount} paused
                              </span>
                            )}
                            {campaign.failedCount > 0 && (
                              <span className="font-semibold text-status-error-fg">
                                {campaign.failedCount} failed
                              </span>
                            )}
                            {!!campaign.billingSkippedCount && (
                              <span className="text-ui-fg-muted">{campaign.billingSkippedCount} skipped</span>
                            )}
                            {campaign.skippedNoEmailCount > 0 && (
                              <span className="text-ui-fg-muted">
                                {campaign.skippedNoEmailCount} skipped (no email)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-top text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedCampaign({
                                  id: campaign._id,
                                  subject: campaign.subject,
                                  billingNotice,
                                })
                              }
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-ui-border bg-ui-surface px-2.5 py-1 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>View recipients</span>
                            </button>
                            {canRetry && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRetry(campaign._id)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1 text-xs font-semibold text-status-warning-fg hover:bg-status-warning-bg disabled:opacity-50"
                              >
                                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Retry failed</span>
                              </button>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleCancel(campaign._id)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-status-error-border bg-status-error-bg px-2.5 py-1 text-xs font-semibold text-status-error-fg hover:bg-status-error-bg disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Cancel</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </WorkspacePanel>
        {/* Send Test Email Card */}
        {canSendParents && (
          <WorkspacePanel compact title="Test email">
            <div className="space-y-3 border-t border-ui-border p-3.5">
              <div>
                <p className="text-sm text-ui-fg-muted">Send a test to your signed-in email address. No parent will receive it.</p>
              </div>
              <div className="space-y-2">
                <label className="sr-only" htmlFor="test-email-template">
                  Test email template
                </label>
                <select
                  id="test-email-template"
                  value={testTemplate}
                  onChange={(e) => setTestTemplate(e.target.value as TemplateKey)}
                  disabled={sendingTest}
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
                  disabled={sendingTest}
                  className={workspacePrimaryClass}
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
    </div>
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
      <p role="status" className="p-6 text-sm text-ui-fg-muted">
        Loading communications outbox...
      </p>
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
