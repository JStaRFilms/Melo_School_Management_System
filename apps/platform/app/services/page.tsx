"use client";

import { useEffect, useMemo, useState } from "react";
import { PlatformRedactable } from "@/StreamPrivacy";
import { useMutation, useQuery } from "convex/react";
import {
  MetricCard,
  PageHeader,
  StatusBadge,
  WorkspaceDialog,
  WorkspacePanel,
  WorkspaceProgressTrack,
  workspaceContentClass,
  workspaceControlClass,
  workspacePrimaryClass,
} from "@school/ui";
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

  return <p className="text-sm font-bold tabular-nums">UTC daily reset in {formatUtcCountdown(nowMs)}</p>;
}

function QuotaMetric({ label, sent, cap }: { label: string; sent: number; cap: number }) {
  const belowCap = cap - sent;
  const percent = cap > 0 ? Math.min(100, Math.round((sent / cap) * 100)) : 100;
  const nearCap = percent >= 90;
  return <MetricCard compact label={label} value={`${sent.toLocaleString()} of ${cap.toLocaleString()}`}
    segments={nearCap ? [{ label: "Quota used", percentage: percent, tone: belowCap <= 0 ? "error" : "warning" }] : undefined}
    footer={<div className="grid gap-1">
      {!nearCap && <WorkspaceProgressTrack label={`${label}: ${percent}% of quota used`} percent={percent} />}
      {belowCap <= 0
        ? <div><StatusBadge label={belowCap === 0 ? "Quota used" : "Over quota"} tone="warning" borderStyle="dashed" /></div>
        : <p className="text-xs text-ui-fg-muted">{belowCap.toLocaleString()} below the cap</p>}
    </div>
  } />;
}

type ResumeRequest =
  | { kind: "all" }
  | { kind: "campaign"; id: Id<"commsCampaigns">; schoolName?: string | null };

export default function PlatformServicesPage() {
  const [utcDay, setUtcDay] = useState(() => Math.floor(Date.now() / 86_400_000));
  const [resumingAll, setResumingAll] = useState(false);
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [resumeRequest, setResumeRequest] = useState<ResumeRequest>();
  const configured = isConvexConfigured();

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
    configured ? queryArgs : "skip",
  );
  const resumeQueue = useMutation(
    api.functions.platform.commsObservability.resumePausedCommsQueue,
  );

  const handleResumeAll = async () => {
    setResumingAll(true);
    try {
      const res = await resumeQueue({});
      setResumeRequest(undefined);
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
      const result = await resumeQueue({ campaignId });
      setResumeRequest(undefined);
      appToast.success("Campaign resume requested", {
        description: result.scheduledCount > 0 ? "The campaign was scheduled for dispatch." : "No paused campaign needed resuming.",
      });
    } catch (error) {
      appToast.error("Could not resume campaign", {
        description: getErrorMessage(error, "Try again in a moment."),
      });
    } finally {
      setResumingId(null);
    }
  };

  const pausedCount = data?.attentionCampaigns.filter(campaign => campaign.status === "paused_quota").length ?? 0;
  const resuming = resumingAll || resumingId !== null;

  return (
    <main id="platform-main" tabIndex={-1} className="platform-content scroll-mt-20">
      <div className={workspaceContentClass}>
        <PageHeader tone="first-bell" eyebrow="Platform / Services" title="Services"
          description="Track email quota, the UTC reset and campaigns needing attention." />
        {!configured || data === null ? (
          <WorkspacePanel title="Services unavailable">
            <p role="alert" className="p-4 text-sm text-ui-fg-muted">Email quota and campaign status aren’t available right now.</p>
          </WorkspacePanel>
        ) : data === undefined ? (
          <WorkspacePanel title="Email quota" compact action={<UtcResetCountdown onUtcDayChange={setUtcDay} />} stackActionOnMobile>
            <p role="status" className="px-3 pb-3 text-sm text-ui-fg-muted sm:px-4">Loading email quota and campaigns…</p>
          </WorkspacePanel>
        ) : (
          <>
            <WorkspacePanel title="Email quota" description={`${data.today.utcDate} · UTC`} compact action={<UtcResetCountdown onUtcDayChange={setUtcDay} />} stackActionOnMobile>
              <div className="grid gap-3 px-3 pb-3 sm:grid-cols-2 sm:px-4 sm:pb-4">
                <QuotaMetric label="Today · UTC" sent={data.today.sentCount} cap={data.today.dailyCap ?? 100} />
                <QuotaMetric label={`Month to date · ${data.monthToDate.utcMonth} UTC`} sent={data.monthToDate.sentCount} cap={data.monthToDate.monthlyCap ?? 3000} />
              </div>
            </WorkspacePanel>

            <WorkspacePanel title="Campaigns needing attention" compact stackActionOnMobile
              description="Paused campaigns can be resumed. Completed campaigns with errors are shown for review."
              action={pausedCount > 0 ? <button type="button" className={workspaceControlClass} disabled={resuming} aria-haspopup="dialog"
                onClick={() => setResumeRequest({ kind: "all" })}>Resume paused queue ({pausedCount})</button> : undefined}>
              <div className="px-3 pb-3 sm:px-4 sm:pb-4">
                {data.attentionCampaigns.length === 0 ? (
                  <p className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg-muted">No paused campaigns or campaigns with errors need attention.</p>
                ) : (
                  <div className="rounded-lg border border-ui-border">
                    <table role="table" className="w-full text-left text-sm max-md:block">
                      <thead className="bg-ui-surface-subtle text-xs text-ui-fg-muted max-md:sr-only">
                        <tr>{["Campaign", "State", "Progress and latest update", "Action"].map(column =>
                          <th key={column} scope="col" className="px-3 py-2.5 font-bold">{column}</th>)}</tr>
                      </thead>
                      <tbody role="rowgroup" className="divide-y divide-ui-border max-md:block md:border-t md:border-ui-border">
                        {data.attentionCampaigns.map(campaign => {
                          const paused = campaign.status === "paused_quota";
                          return (
                            <tr role="row" key={campaign.campaignId} className="max-md:grid max-md:gap-2 max-md:p-3">
                              <td role="cell" className="md:px-3 md:py-2.5">
                                <p className="font-bold capitalize [overflow-wrap:anywhere]">{campaign.triggerKind.replaceAll("_", " ")}</p>
                                <p className="text-xs text-ui-fg-muted [overflow-wrap:anywhere]">{campaign.schoolName ? <PlatformRedactable id={`${campaign.campaignId}:service-campaign`} kind="name" value={campaign.schoolName} /> : "Deleted school"} · {campaign.audienceKind}</p>
                              </td>
                              <td role="cell" className="md:px-3 md:py-2.5"><StatusBadge label={paused ? "Paused · quota" : "Completed with errors"}
                                tone={paused ? "warning" : "error"} borderStyle={paused ? "dashed" : "dotted"} /></td>
                              <td role="cell" className="space-y-0.5 text-xs md:px-3 md:py-2.5">
                                <p className="font-semibold">{campaign.sentCount}/{campaign.totalRecipients} sent
                                  {campaign.pausedCount > 0 && <span className="text-status-warning-fg"> · {campaign.pausedCount} paused</span>}
                                  {campaign.failedCount > 0 && <span className="text-status-error-fg"> · {campaign.failedCount} failed</span>}</p>
                                {campaign.pauseResumeAt && <p className="text-ui-fg-muted">Next resume: {formatUtcTimestamp(campaign.pauseResumeAt)}</p>}
                                {campaign.lastErrorCode && <p className="text-status-error-fg [overflow-wrap:anywhere]">{campaign.lastErrorCode}</p>}
                              </td>
                              <td role="cell" className="md:px-3 md:py-2.5">
                                {paused ? (
                                  <button type="button" className={workspaceControlClass} disabled={resuming} aria-haspopup="dialog"
                                    onClick={() => setResumeRequest({ kind: "campaign", id: campaign.campaignId, schoolName: campaign.schoolName })}>Resume campaign</button>
                                ) : <a className="inline-flex min-h-11 items-center text-xs font-bold text-ui-accent-fg underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg" href="#delivery-health">Review delivery health</a>}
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

            <div id="delivery-health" className="scroll-mt-20">
              <WorkspacePanel title="Delivery health" compact stackActionOnMobile
                description={`Resend · ${data.configuredSenderStatus.domain ?? "No sender domain configured"}`}
                action={<StatusBadge label={data.configuredSenderStatus.configured ? "Sender configured" : "Configuration incomplete"}
                  tone={data.configuredSenderStatus.configured ? "success" : "warning"} borderStyle={data.configuredSenderStatus.configured ? "solid" : "dashed"} />}>
                <div className="space-y-3 px-3 pb-3 text-sm sm:px-4 sm:pb-4">
                  <p className="text-ui-fg-muted">Sent counts don’t confirm inbox delivery.</p>
                  <dl className="divide-y divide-ui-border">
                    {[
                      ["Sent today", data.today.sentCount],
                      ["In flight today", data.today.reservedCount],
                      ["Failed", `${data.today.failedCount} today · ${data.monthToDate.failedCount} this month`],
                      ["Paused deliveries", `${data.today.quotaPausedCount} today · ${data.monthToDate.quotaPausedCount} this month`],
                      ["Rate limited", `${data.today.rateLimitedCount} today · ${data.monthToDate.rateLimitedCount} this month`],
                      ["Last successful send", formatUtcTimestamp(data.lastSuccessAt)],
                      ["Last error", data.lastErrorAt ? [formatUtcTimestamp(data.lastErrorAt), data.lastErrorCode].filter(Boolean).join(" · ") : "No errors recorded"],
                    ].map(([label, value]) => <div key={label} className="grid grid-cols-2 gap-3 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                      <dt className="text-ui-fg-muted">{label}</dt>
                      <dd className="font-bold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                    </div>)}
                    <div className="grid gap-2 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                      <dt className="text-ui-fg-muted">Sender checks</dt>
                      <dd className="flex flex-wrap gap-1.5">
                        {[
                          { label: "Email provider", ok: data.configuredSenderStatus.hasApiKey ?? data.configuredSenderStatus.configured },
                          { label: "Sender address", ok: data.configuredSenderStatus.hasFromAddress ?? Boolean(data.configuredSenderStatus.domain) },
                          { label: "Portal link", ok: data.configuredSenderStatus.hasPortalBaseUrl ?? data.configuredSenderStatus.configured },
                        ].map(({ label, ok }) => <StatusBadge key={label} label={`${label}: ${ok ? "configured" : "missing"}`}
                          tone={ok ? "success" : "warning"} borderStyle={ok ? "solid" : "dashed"} />)}
                      </dd>
                    </div>
                  </dl>
                  <section aria-labelledby="school-volume-heading" className="space-y-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 sm:p-4">
                    <h3 id="school-volume-heading" className="text-base font-extrabold tracking-tight">Per-school 30-day send volume</h3>
                    {data.perSchool30DayTruncated && <p className="text-xs text-status-warning-fg">Counts cover the latest 5,000 recorded sends.</p>}
                    {data.perSchool30Day.length === 0 ? <p className="text-sm text-ui-fg-muted">No school email sends were recorded in the past 30 days.</p> : (
                      <ul className="divide-y divide-ui-border rounded-lg border border-ui-border">
                        {data.perSchool30Day.map(row => <li key={row.schoolId} className="flex items-start justify-between gap-3 p-3">
                          <span className="min-w-0 font-bold [overflow-wrap:anywhere]">{row.schoolName ? <PlatformRedactable id={`${row.schoolId}:service-delivery`} kind="name" value={row.schoolName} /> : "Deleted school"}</span>
                          <span className="shrink-0 text-xs tabular-nums text-ui-fg-muted">{row.sentCount.toLocaleString()} sent</span>
                        </li>)}
                      </ul>
                    )}
                  </section>
                </div>
              </WorkspacePanel>
            </div>
          </>
        )}

        {resumeRequest && (
          <WorkspaceDialog title={resumeRequest.kind === "all" ? "Resume paused queue?" : "Resume campaign?"}
            description={resumeRequest.kind === "all" ? `${pausedCount} paused ${pausedCount === 1 ? "campaign" : "campaigns"}` : resumeRequest.schoolName
              ? <PlatformRedactable id={`${resumeRequest.id}:resume-campaign`} kind="name" value={resumeRequest.schoolName} />
              : "Deleted school"}
            placement="right" closeDisabled={resuming} onClose={() => setResumeRequest(undefined)}>
            <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">
              <p className="font-bold">{resumeRequest.kind === "all" ? "Paused campaigns will be scheduled to resume." : "Only the selected campaign will be scheduled to resume."}</p>
              <p className="mt-1 text-ui-fg-muted">A resume request doesn’t reset quota or confirm email delivery.</p>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
              <button type="button" className={workspaceControlClass} disabled={resuming} onClick={() => setResumeRequest(undefined)}>Cancel</button>
              <button type="button" className={workspacePrimaryClass} disabled={resuming || (resumeRequest.kind === "all" && pausedCount === 0)}
                onClick={() => void (resumeRequest.kind === "all" ? handleResumeAll() : handleResumeOne(resumeRequest.id))}>
                {resuming ? "Requesting resume…" : resumeRequest.kind === "all" ? "Resume paused queue" : "Resume campaign"}
              </button>
            </div>
          </WorkspaceDialog>
        )}
      </div>
    </main>
  );
}
