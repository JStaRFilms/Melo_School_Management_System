"use client";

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

export default function PlatformServicesPage() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resumingAll, setResumingAll] = useState(false);
  const [resumingId, setResumingId] = useState<string | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const queryArgs = useMemo(() => {
    const today = new Date(nowMs);
    const utcDate = today.toISOString().slice(0, 10);
    const utcMonth = utcDate.slice(0, 7);
    const dayStart = Date.parse(`${utcDate}T00:00:00Z`);
    const windowStartMs = dayStart - 29 * 86_400_000;
    return { utcDate, utcMonth, windowStartMs };
    // Only re-key when the UTC date changes, not every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(nowMs / 86_400_000)]);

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
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8 sm:py-8 text-slate-900">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Platform observability</span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
            Platform Services
          </h1>
          <p className="max-w-2xl text-sm text-slate-600">
            Monitor external service health, daily and monthly email quotas, and paused queues
            across all schools.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs">
          <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <span>UTC daily reset in</span>
          <span className="font-mono font-bold text-slate-950">
            {formatUtcCountdown(nowMs)}
          </span>
        </div>
      </header>

      {data === undefined ? (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500"
        >
          Loading platform service telemetry...
        </div>
      ) : (
        <>
          {/* Resend Email Health Card */}
          <section
            aria-labelledby="resend-health-heading"
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                  <Mail className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="resend-health-heading"
                    className="text-base font-extrabold tracking-tight text-slate-950"
                  >
                    Resend Email Health
                  </h2>
                  <p className="text-xs text-slate-500">
                    Active sender domain:{" "}
                    <span className="font-mono font-semibold text-slate-800">
                      {data.configuredSenderStatus.domain ?? "Not configured"}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                    data.configuredSenderStatus.configured
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-amber-200 bg-amber-50 text-amber-900"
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
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-700">
                      Today&apos;s UTC usage ({data.today.utcDate})
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
                      {dailySent}{" "}
                      <span className="text-sm font-semibold text-slate-500">
                        / {dailyCap} emails
                      </span>
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      dailyPct >= 90
                        ? "bg-rose-100 text-rose-800"
                        : dailyPct >= 70
                          ? "bg-amber-100 text-amber-900"
                          : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {dailyPct}%
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      dailyPct >= 90
                        ? "bg-rose-500"
                        : dailyPct >= 70
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                    }`}
                    style={{ width: `${dailyPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>In flight: {data.today.reservedCount}</span>
                  <span>Paused: {data.today.quotaPausedCount}</span>
                  <span>429 rate limits: {data.today.rateLimitedCount}</span>
                  <span>Failed: {data.today.failedCount}</span>
                </div>
              </div>

              {/* Month-to-date */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-700">
                      Month-to-date ({data.monthToDate.utcMonth})
                    </p>
                    <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
                      {monthlySent}{" "}
                      <span className="text-sm font-semibold text-slate-500">
                        / {monthlyCap} emails
                      </span>
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      monthlyPct >= 90
                        ? "bg-rose-100 text-rose-800"
                        : monthlyPct >= 70
                          ? "bg-amber-100 text-amber-900"
                          : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {monthlyPct}%
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      monthlyPct >= 90
                        ? "bg-rose-500"
                        : monthlyPct >= 70
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                    }`}
                    style={{ width: `${monthlyPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>Paused: {data.monthToDate.quotaPausedCount}</span>
                  <span>429 rate limits: {data.monthToDate.rateLimitedCount}</span>
                  <span>Failed: {data.monthToDate.failedCount}</span>
                </div>
              </div>
            </div>

            {/* Env & Status Strip */}
            <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                <p className="font-semibold text-slate-500">Last successful send</p>
                <p className="mt-1 font-bold text-slate-900">
                  {formatUtcTimestamp(data.lastSuccessAt)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                <p className="font-semibold text-slate-500">Last error</p>
                <p className="mt-1 font-bold text-slate-900">
                  {data.lastErrorAt ? (
                    <>
                      {formatUtcTimestamp(data.lastErrorAt)}{" "}
                      {data.lastErrorCode && (
                        <span className="ml-1 rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] text-rose-700">
                          {data.lastErrorCode}
                        </span>
                      )}
                    </>
                  ) : (
                    "No errors recorded"
                  )}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/70 bg-white p-3 space-y-1">
                <p className="font-semibold text-slate-500">Environment checklist</p>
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
                          ? "bg-emerald-50 text-emerald-800"
                          : "bg-rose-50 text-rose-800"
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
            className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden"
          >
            <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2
                  id="attention-queue-heading"
                  className="text-base font-extrabold tracking-tight text-slate-950"
                >
                  Paused &amp; Attention Queue
                </h2>
                <p className="text-xs text-slate-500">
                  Campaigns paused for quota limits or completed with delivery errors across all
                  schools.
                </p>
              </div>
              <button
                type="button"
                disabled={pausedCount === 0 || resumingAll}
                onClick={handleResumeAll}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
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
              <div className="p-8 text-center text-sm text-slate-500">
                All school email queues are healthy. No paused or errored campaigns require
                attention.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-100 text-left text-sm">
                  <thead className="bg-slate-50/70 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-5 py-3">School</th>
                      <th className="px-4 py-3">Trigger &amp; Status</th>
                      <th className="px-4 py-3">Progress</th>
                      <th className="px-4 py-3">Next resume / Error</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.attentionCampaigns.map((campaign) => {
                      const isPaused = campaign.status === "paused_quota";
                      return (
                        <tr key={campaign.campaignId} className="hover:bg-slate-50/50">
                          <td className="px-5 py-3.5 font-semibold text-slate-900">
                            {campaign.schoolName ?? "Deleted school"}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                isPaused
                                  ? "border-amber-200 bg-amber-50 text-amber-900"
                                  : "border-rose-200 bg-rose-50 text-rose-800"
                              }`}
                            >
                              {isPaused ? (
                                <PauseCircle className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{isPaused ? "Paused (quota)" : "Completed with errors"}</span>
                            </span>
                            <p className="mt-1 text-xs text-slate-500">
                              {campaign.triggerKind.replaceAll("_", " ")} · {campaign.audienceKind}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-700">
                            <span className="font-semibold">
                              {campaign.sentCount}/{campaign.totalRecipients} sent
                            </span>
                            {campaign.pausedCount > 0 && (
                              <span className="ml-2 text-amber-800">
                                {campaign.pausedCount} paused
                              </span>
                            )}
                            {campaign.failedCount > 0 && (
                              <span className="ml-2 text-rose-700">
                                {campaign.failedCount} failed
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-600">
                            {campaign.pauseResumeAt && (
                              <p>{formatUtcTimestamp(campaign.pauseResumeAt)}</p>
                            )}
                            {campaign.lastErrorCode && (
                              <span className="inline-block rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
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
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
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
            className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden"
          >
            <div className="border-b border-slate-100 p-5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <h2
                  id="school-volume-heading"
                  className="text-base font-extrabold tracking-tight text-slate-950"
                >
                  Per-school 30-day send volume
                </h2>
              </div>
              {data.perSchool30DayTruncated && (
                <span className="text-xs font-semibold text-amber-800">
                  Showing latest 5,000 delivered emails
                </span>
              )}
            </div>

            {data.perSchool30Day.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No school emails have been delivered in the past 30 days.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.perSchool30Day.map((row) => {
                  const width = Math.max(4, Math.round((row.sentCount / maxSchoolSent) * 100));
                  return (
                    <li key={row.schoolId} className="px-5 py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-semibold text-slate-900">
                          {row.schoolName ?? "Deleted school"}
                        </span>
                        <span className="font-mono text-xs font-bold text-slate-700">
                          {row.sentCount} {row.sentCount === 1 ? "email" : "emails"}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-slate-900"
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
