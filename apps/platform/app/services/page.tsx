"use client";

import { PlatformRedactable } from "@/StreamPrivacy";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  PauseCircle,
  Play,
  XCircle,
} from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { isConvexConfigured } from "@/convex-runtime";

function formatUtcCountdown(nowMs: number): string {
  const current = new Date(nowMs);
  const nextMidnight = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate() + 1,
    0,
    0,
    0,
  );
  const diffSeconds = Math.max(0, Math.floor((nextMidnight - nowMs) / 1000));
  const hours = Math.floor(diffSeconds / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;
  return `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

function formatUtcTimestamp(ms: number | null | undefined): string {
  if (!ms) return "None recorded";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(ms));
}

function UtcResetCountdown({
  onUtcDayChange,
}: {
  onUtcDayChange?: (utcDay: number) => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const utcDay = Math.floor(nowMs / 86_400_000);

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    onUtcDayChange?.(utcDay);
  }, [onUtcDayChange, utcDay]);

  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-ui-border bg-ui-surface px-3.5 py-2 text-xs font-semibold text-ui-fg shadow-xs">
      <Clock className="h-4 w-4 text-ui-fg-muted" aria-hidden="true" />
      <span>UTC daily reset in</span>
      <span className="font-mono font-bold text-ui-fg">
        {formatUtcCountdown(nowMs)}
      </span>
    </div>
  );
}

export default function PlatformServicesPage() {
  const [utcDay, setUtcDay] = useState(() => Math.floor(Date.now() / 86_400_000));
  const [resumingAll, setResumingAll] = useState(false);
  const [resumingId, setResumingId] = useState<string | null>(null);

  const queryArgs = useMemo(() => {
    const today = new Date(utcDay * 86_400_000);
    const utcDate = today.toISOString().slice(0, 10);
    const utcMonth = utcDate.slice(0, 7);
    const dayStart = Date.parse(`${utcDate}T00:00:00Z`);
    const windowStartMs = dayStart - 29 * 86_400_000;
    return { utcDate, utcMonth, windowStartMs };
  }, [utcDay]);

  const data = useQuery(
    api.functions.platform.commsObservability.getPlatformEmailObservability,
    isConvexConfigured() ? queryArgs : "skip",
  );
  const resumeQueue = useMutation(
    api.functions.platform.commsObservability.resumePausedCommsQueue,
  );

  const handleResumeAll = async () => {
    setResumingAll(true);
    try {
      const res = await resumeQueue({});
      appToast.success("Paused queue resume requested", {
        description:
          res.scheduledCount > 0
            ? `Scheduled ${res.scheduledCount} paused ${
                res.scheduledCount === 1 ? "campaign" : "campaigns"
              } for dispatch.`
            : "No paused campaigns needed resuming.",
      });
    } catch (error) {
      appToast.error("Could not resume paused queue", {
        description: getErrorMessage(error, "Try again in a moment."),
      });
    } finally {
      setResumingAll(false);
    }
  };

  const handleResumeOne = async (campaignId: Id<"commsCampaigns">) => {
    setResumingId(campaignId);
    try {
      await resumeQueue({ campaignId });
      appToast.success("Campaign resumed", {
        description: "The campaign has been returned to the send queue.",
      });
    } catch (error) {
      appToast.error("Could not resume campaign", {
        description: getErrorMessage(error, "Try again in a moment."),
      });
    } finally {
      setResumingId(null);
    }
  };

  const dailySent = data?.today.sentCount ?? 0;
  const dailyCap = data?.today.dailyCap ?? 100;
  const dailyPct = dailyCap > 0 ? Math.min(100, Math.round((dailySent / dailyCap) * 100)) : 100;

  const monthlySent = data?.monthToDate.sentCount ?? 0;
  const monthlyCap = data?.monthToDate.monthlyCap ?? 3000;
  const monthlyPct =
    monthlyCap > 0 ? Math.min(100, Math.round((monthlySent / monthlyCap) * 100)) : 100;

  const pausedCount = (data?.attentionCampaigns ?? []).filter(
    (c) => c.status === "paused_quota",
  ).length;
  const maxSchoolSent = Math.max(
    1,
    ...(data?.perSchool30Day ?? []).map((entry) => entry.sentCount),
  );

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8 sm:py-8 text-ui-fg">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-ui-fg-muted">
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Platform observability</span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ui-fg sm:text-3xl">
            Platform Services
          </h1>
          <p className="max-w-2xl text-sm text-ui-fg-muted">
            Monitor external service health, daily and monthly email quotas, and paused queues
            across all schools.
          </p>
        </div>

        <UtcResetCountdown onUtcDayChange={setUtcDay} />
      </header>

      {data === undefined ? (
        <div
          role="status"
          className="rounded-2xl border border-ui-border bg-ui-surface p-10 text-center text-sm text-ui-fg-muted"
        >
          Loading platform service telemetry...
        </div>
      ) : (
        <>
          {/* Resend Email Health Card */}
          <section
            aria-labelledby="resend-health-heading"
            className="rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-xs space-y-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ui-accent text-ui-accent-contrast">
                  <Mail className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="resend-health-heading"
                    className="text-base font-extrabold tracking-tight text-ui-fg"
                  >
                    Resend Email Health
                  </h2>
                  <p className="text-xs text-ui-fg-muted">
                    Active sender domain:{" "}
                    <span className="font-mono font-semibold text-ui-fg">
                      {data.configuredSenderStatus.domain ?? "Not configured"}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                    data.configuredSenderStatus.configured
                      ? "border-status-success-border bg-status-success-bg text-status-success-fg"
                      : "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
                  }`}
                >
                  {data.configuredSenderStatus.configured ? (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {data.configuredSenderStatus.configured
                      ? "Sender configured"
                      : "Configuration incomplete"}
                  </span>
                </span>
              </div>
            </div>

            {/* Quota Meters */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Today UTC */}
              <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-ui-fg">
                      Today&apos;s UTC usage ({data.today.utcDate})
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-ui-fg">
                      {dailySent}{" "}
                      <span className="text-sm font-semibold text-ui-fg-muted">
                        / {dailyCap} emails
                      </span>
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      dailyPct >= 90
                        ? "bg-status-error-bg text-status-error-fg"
                        : dailyPct >= 70
                          ? "bg-status-warning-bg text-status-warning-fg"
                          : "bg-status-success-bg text-status-success-fg"
                    }`}
                  >
                    {dailyPct}%
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-ui-surface-subtle"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      dailyPct >= 90
                        ? "bg-status-error-border"
                        : dailyPct >= 70
                          ? "bg-status-warning-border"
                          : "bg-status-success-border"
                    }`}
                    style={{ width: `${dailyPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ui-fg-muted">
                  <span>In flight: {data.today.reservedCount}</span>
                  <span>Paused: {data.today.quotaPausedCount}</span>
                  <span>429 rate limits: {data.today.rateLimitedCount}</span>
                  <span>Failed: {data.today.failedCount}</span>
                </div>
              </div>

              {/* Month-to-date */}
              <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-ui-fg">
                      Month-to-date ({data.monthToDate.utcMonth})
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-ui-fg">
                      {monthlySent}{" "}
                      <span className="text-sm font-semibold text-ui-fg-muted">
                        / {monthlyCap} emails
                      </span>
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      monthlyPct >= 90
                        ? "bg-status-error-bg text-status-error-fg"
                        : monthlyPct >= 70
                          ? "bg-status-warning-bg text-status-warning-fg"
                          : "bg-status-success-bg text-status-success-fg"
                    }`}
                  >
                    {monthlyPct}%
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-ui-surface-subtle"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      monthlyPct >= 90
                        ? "bg-status-error-border"
                        : monthlyPct >= 70
                          ? "bg-status-warning-border"
                          : "bg-status-success-border"
                    }`}
                    style={{ width: `${monthlyPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ui-fg-muted">
                  <span>Paused: {data.monthToDate.quotaPausedCount}</span>
                  <span>429 rate limits: {data.monthToDate.rateLimitedCount}</span>
                  <span>Failed: {data.monthToDate.failedCount}</span>
                </div>
              </div>
            </div>

            {/* Env & Status Strip */}
            <div className="grid grid-cols-1 gap-3 border-t border-ui-border pt-4 text-xs sm:grid-cols-3">
              <div className="rounded-xl border border-ui-border bg-ui-surface p-3">
                <p className="font-semibold text-ui-fg-muted">Last successful send</p>
                <p className="mt-1 font-bold text-ui-fg">
                  {formatUtcTimestamp(data.lastSuccessAt)}
                </p>
              </div>
              <div className="rounded-xl border border-ui-border bg-ui-surface p-3">
                <p className="font-semibold text-ui-fg-muted">Last error</p>
                <p className="mt-1 font-bold text-ui-fg">
                  {data.lastErrorAt ? (
                    <>
                      {formatUtcTimestamp(data.lastErrorAt)}{" "}
                      {data.lastErrorCode && (
                        <span className="ml-1 rounded bg-status-error-bg px-1.5 py-0.5 font-mono text-[10px] text-status-error-fg">
                          {data.lastErrorCode}
                        </span>
                      )}
                    </>
                  ) : (
                    "No errors recorded"
                  )}
                </p>
              </div>
              <div className="rounded-xl border border-ui-border bg-ui-surface p-3 space-y-1">
                <p className="font-semibold text-ui-fg-muted">Environment checklist</p>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[
                    { key: "RESEND_API_KEY", ok: data.configuredSenderStatus.hasApiKey ?? data.configuredSenderStatus.configured },
                    { key: "MELO_EMAIL_FROM", ok: data.configuredSenderStatus.hasFromAddress ?? Boolean(data.configuredSenderStatus.domain) },
                    { key: "PORTAL_BASE_URL", ok: data.configuredSenderStatus.hasPortalBaseUrl ?? data.configuredSenderStatus.configured },
                  ].map((env) => (
                    <span
                      key={env.key}
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        env.ok
                          ? "bg-status-success-bg text-status-success-fg"
                          : "bg-status-error-bg text-status-error-fg"
                      }`}
                    >
                      {env.ok ? (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                      )}
                      {env.key}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Paused / Attention Queue */}
          <section
            aria-labelledby="attention-queue-heading"
            className="rounded-2xl border border-ui-border bg-ui-surface shadow-xs overflow-hidden"
          >
            <div className="flex flex-col gap-3 border-b border-ui-border p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2
                  id="attention-queue-heading"
                  className="text-base font-extrabold tracking-tight text-ui-fg"
                >
                  Paused &amp; Attention Queue
                </h2>
                <p className="text-xs text-ui-fg-muted">
                  Campaigns paused for quota limits or completed with delivery errors across all
                  schools.
                </p>
              </div>
              <button
                type="button"
                disabled={pausedCount === 0 || resumingAll}
                onClick={handleResumeAll}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-ui-accent px-4 py-2 text-xs font-bold text-ui-accent-contrast shadow-xs transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {resumingAll ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Resuming...</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Resume paused queue now ({pausedCount})</span>
                  </>
                )}
              </button>
            </div>

            {data.attentionCampaigns.length === 0 ? (
              <div className="p-8 text-center text-sm text-ui-fg-muted">
                All school email queues are healthy. No paused or errored campaigns require
                attention.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-ui-border text-left text-sm">
                  <thead className="bg-ui-surface-subtle text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
                    <tr>
                      <th className="px-5 py-3">School</th>
                      <th className="px-4 py-3">Trigger &amp; Status</th>
                      <th className="px-4 py-3">Progress</th>
                      <th className="px-4 py-3">Next resume / Error</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border">
                    {data.attentionCampaigns.map((campaign) => {
                      const isPaused = campaign.status === "paused_quota";
                      return (
                        <tr key={campaign.campaignId} className="hover:bg-ui-surface-subtle">
                          <td className="px-5 py-3.5 font-semibold text-ui-fg">
                            {campaign.schoolName ? <PlatformRedactable id={`${campaign.campaignId}:service-campaign`} kind="name" value={campaign.schoolName} /> : "Deleted school"}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                isPaused
                                  ? "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
                                  : "border-status-error-border bg-status-error-bg text-status-error-fg"
                              }`}
                            >
                              {isPaused ? (
                                <PauseCircle className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{isPaused ? "Paused (quota)" : "Completed with errors"}</span>
                            </span>
                            <p className="mt-1 text-xs text-ui-fg-muted">
                              {campaign.triggerKind.replaceAll("_", " ")} · {campaign.audienceKind}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-ui-fg">
                            <span className="font-semibold">
                              {campaign.sentCount}/{campaign.totalRecipients} sent
                            </span>
                            {campaign.pausedCount > 0 && (
                              <span className="ml-2 text-status-warning-fg">
                                {campaign.pausedCount} paused
                              </span>
                            )}
                            {campaign.failedCount > 0 && (
                              <span className="ml-2 text-status-error-fg">
                                {campaign.failedCount} failed
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-ui-fg-muted">
                            {campaign.pauseResumeAt && (
                              <p>{formatUtcTimestamp(campaign.pauseResumeAt)}</p>
                            )}
                            {campaign.lastErrorCode && (
                              <span className="inline-block rounded bg-status-error-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-status-error-fg">
                                {campaign.lastErrorCode}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            {isPaused && (
                              <button
                                type="button"
                                disabled={resumingId === campaign.campaignId || resumingAll}
                                onClick={() => handleResumeOne(campaign.campaignId)}
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-3 py-1 text-xs font-semibold text-ui-fg hover:bg-ui-surface-subtle disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" aria-hidden="true" />
                                <span>Resume</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Per-school 30-day send breakdown */}
          <section
            aria-labelledby="school-volume-heading"
            className="rounded-2xl border border-ui-border bg-ui-surface shadow-xs overflow-hidden"
          >
            <div className="border-b border-ui-border p-5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-ui-fg-muted" aria-hidden="true" />
                <h2
                  id="school-volume-heading"
                  className="text-base font-extrabold tracking-tight text-ui-fg"
                >
                  Per-school 30-day send volume
                </h2>
              </div>
              {data.perSchool30DayTruncated && (
                <span className="text-xs font-semibold text-status-warning-fg">
                  Showing latest 5,000 delivered emails
                </span>
              )}
            </div>

            {data.perSchool30Day.length === 0 ? (
              <div className="p-8 text-center text-sm text-ui-fg-muted">
                No school emails have been delivered in the past 30 days.
              </div>
            ) : (
              <ul className="divide-y divide-ui-border">
                {data.perSchool30Day.map((row) => {
                  const width = Math.max(4, Math.round((row.sentCount / maxSchoolSent) * 100));
                  return (
                    <li key={row.schoolId} className="px-5 py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-semibold text-ui-fg">
                          {row.schoolName ? <PlatformRedactable id={`${row.schoolId}:service-delivery`} kind="name" value={row.schoolName} /> : "Deleted school"}
                        </span>
                        <span className="font-mono text-xs font-bold text-ui-fg">
                          {row.sentCount} {row.sentCount === 1 ? "email" : "emails"}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-ui-surface-subtle">
                        <div
                          className="h-full rounded-full bg-ui-accent"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
