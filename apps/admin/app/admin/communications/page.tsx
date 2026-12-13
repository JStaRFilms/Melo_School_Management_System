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
import { AdminSurface } from "@/components/ui/AdminSurface";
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
    className: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  queued: {
    label: "Queued",
    className: "bg-slate-100 text-slate-700 border-slate-200",
  },
  sending: {
    label: "Sending",
    className: "bg-sky-50 text-sky-800 border-sky-200",
  },
  paused_quota: {
    label: "Paused (quota)",
    className: "bg-amber-50 text-amber-900 border-amber-200",
  },
  completed: {
    label: "Completed",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  completed_with_errors: {
    label: "Completed with errors",
    className: "bg-rose-50 text-rose-800 border-rose-200",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-slate-100 text-slate-500 border-slate-200",
  },
};

const DELIVERY_STATE_BADGES: Record<string, string> = {
  pending: "bg-slate-100 text-slate-700",
  sending: "bg-sky-100 text-sky-800",
  sent: "bg-emerald-100 text-emerald-800",
  paused_quota: "bg-amber-100 text-amber-900",
  failed: "bg-rose-100 text-rose-800",
  cancelled: "bg-slate-100 text-slate-500",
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
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="campaign-recipients-title"
        className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl flex flex-col sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <h2
              id="campaign-recipients-title"
              className="text-base font-extrabold tracking-tight text-slate-950"
            >
              Campaign recipients
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-500">{subject}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recipients modal"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          {deliveriesStatus === "LoadingFirstPage" ? (
            <p role="status" className="py-8 text-center text-sm text-slate-500">
              Loading recipient deliveries...
            </p>
          ) : deliveries.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No deliverable parent email addresses were queued for this campaign.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-slate-100">
                {deliveries.map((row) => (
                  <li
                    key={row._id}
                    className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {row.recipientName}
                      </p>
                      <p className="truncate font-mono text-xs text-slate-500">
                        {row.recipientEmail}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          DELIVERY_STATE_BADGES[row.state] ?? "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {billingNotice && row.lastErrorCode === "provider_unconfirmed" ? "Acceptance unconfirmed"
                          : billingNotice && row.state === "sent" ? "Accepted by provider" : row.state.replaceAll("_", " ")}
                      </span>
                      {row.sentAt && (
                        <span className="text-[11px] text-slate-500">
                          {formatDateTimeInTimezone(row.sentAt, timezone)}
                        </span>
                      )}
                      {row.lastErrorCode && !billingNotice && (
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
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
                    className="inline-flex min-h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Load more recipients
                  </button>
                </div>
              )}
              {deliveriesStatus === "LoadingMore" && (
                <p role="status" className="pt-3 text-center text-xs text-slate-500">
                  Loading more recipients...
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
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
    <div className="min-h-full w-full bg-slate-50/40">
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 pb-20 text-slate-900 sm:p-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
              Communications Outbox
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
              Track parent email notifications for result releases, report card amendments, and
              calendar events. Times are displayed in{" "}
              <span className="font-semibold text-slate-800">{timezone}</span>.
            </p>
          </div>

          <Link
            href="/admin/settings#communications"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 sm:self-auto"
          >
            <Settings className="h-4 w-4 text-slate-400" aria-hidden="true" />
            <span>Configure email &amp; timezone settings</span>
          </Link>
        </header>

        {/* Summary KPI Strip */}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
            <dt className="text-xs font-semibold text-slate-500">Recent campaigns</dt>
            <dd className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
              {totals.campaigns}
            </dd>
          </div>
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-xs">
            <dt className="text-xs font-semibold text-emerald-800">Accepted by provider</dt>
            <dd className="mt-1 text-2xl font-extrabold tracking-tight text-emerald-950">
              {totals.sent}
            </dd>
          </div>
          <div className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-4 shadow-xs">
            <dt className="text-xs font-semibold text-amber-800">Paused (quota)</dt>
            <dd className="mt-1 text-2xl font-extrabold tracking-tight text-amber-950">
              {totals.paused}
            </dd>
          </div>
          <div className="rounded-2xl border border-rose-200/80 bg-rose-50/40 p-4 shadow-xs">
            <dt className="text-xs font-semibold text-rose-800">Failed deliveries</dt>
            <dd className="mt-1 text-2xl font-extrabold tracking-tight text-rose-950">
              {totals.failed}
            </dd>
          </div>
        </dl>

        {/* Send Test Email Card */}
        {canSendParents && (
          <AdminSurface
            intensity="medium"
            rounded="2xl"
            className="border-slate-200/80 bg-white p-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1">
                <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-950">
                  <Mail className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Send test email to me</span>
                </h2>
                <p className="text-xs text-slate-500">
                  Sends a <span className="font-mono font-semibold">[TEST]</span> preview strictly
                  to your own signed-in account email using your school&apos;s current sender and
                  reply-to settings.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label className="sr-only" htmlFor="test-email-template">
                  Test email template
                </label>
                <select
                  id="test-email-template"
                  value={testTemplate}
                  onChange={(e) => setTestTemplate(e.target.value as TemplateKey)}
                  disabled={sendingTest}
                  className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-slate-400"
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
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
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
          </AdminSurface>
        )}

        {/* Campaigns Table */}
        <AdminSurface
          intensity="medium"
          rounded="2xl"
          className="overflow-hidden border-slate-200/80 bg-white"
        >
          <div className="border-b border-slate-100 px-5 py-4 flex items-center justify-between gap-3">
            <h2 className="text-base font-extrabold tracking-tight text-slate-950">
              Delivery history
            </h2>
            <span className="text-xs font-semibold text-slate-500">
              Latest 50 campaigns
            </span>
          </div>

          {campaigns === undefined ? (
            <p role="status" className="p-8 text-center text-sm text-slate-500">
              Loading campaigns...
            </p>
          ) : campaigns.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Mail className="mx-auto h-7 w-7 text-slate-300" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-700">
                No email campaigns yet
              </p>
              <p className="text-xs text-slate-500">
                Parent notifications from result releases, report amendments, and calendar events
                will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
                <thead className="bg-slate-50/70 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Campaign</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Scheduled / Sent</th>
                    <th className="px-4 py-3">Delivery counts</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {campaigns.map((campaign) => {
                    const badge = STATUS_BADGES[campaign.status] ?? {
                      label: campaign.status,
                      className: "bg-slate-100 text-slate-700 border-slate-200",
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
                      <tr key={campaign._id} className="hover:bg-slate-50/50">
                        <td className="px-5 py-3.5 align-top">
                          <p className="font-semibold text-slate-900">
                            {TRIGGER_LABELS[campaign.triggerKind] ?? campaign.triggerKind}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 line-clamp-1">
                            {campaign.subject}
                          </p>
                          {campaign.lastErrorCode && (
                            <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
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
                            <p className="mt-1 text-[11px] text-amber-800">
                              Auto-resumes {formatDateTimeInTimezone(campaign.pauseResumeAt, timezone)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTimeInTimezone(campaign.scheduledFor, timezone)}
                        </td>
                        <td className="px-4 py-3.5 align-top text-xs text-slate-700">
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            <span className="font-semibold text-emerald-800">
                              {campaign.sentCount}/{campaign.totalRecipients} {billingNotice ? "accepted by provider" : "sent"}
                            </span>
                            {campaign.pausedCount > 0 && (
                              <span className="font-semibold text-amber-800">
                                {campaign.pausedCount} paused
                              </span>
                            )}
                            {campaign.failedCount > 0 && (
                              <span className="font-semibold text-rose-700">
                                {campaign.failedCount} failed
                              </span>
                            )}
                            {!!campaign.billingSkippedCount && (
                              <span className="text-ui-fg-muted">{campaign.billingSkippedCount} skipped</span>
                            )}
                            {campaign.skippedNoEmailCount > 0 && (
                              <span className="text-slate-500">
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
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>View recipients</span>
                            </button>
                            {canRetry && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRetry(campaign._id)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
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
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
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
        </AdminSurface>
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
      <p role="status" className="p-6 text-sm text-slate-600">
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
