"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { AlertTriangle, Clock, Globe, Loader2, Mail, Save, Send } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { isConvexConfigured } from "@/convex-runtime";
import { COMMON_SCHOOL_TIMEZONES } from "@/commsSchedule";

const schoolBranding = api.functions.academic.schoolBranding;

export function CommunicationsSettingsCard({
  schoolId,
  canEdit,
}: {
  schoolId: Id<"schools">;
  canEdit: boolean;
}) {
  const settings = useQuery(
    schoolBranding.getSchoolCommsSettings,
    isConvexConfigured() ? { schoolId } : "skip",
  );
  const updateComms = useMutation(schoolBranding.updateSchoolCommsSettings);

  const [timezone, setTimezone] = useState("Africa/Lagos");
  const [defaultReleaseTime, setDefaultReleaseTime] = useState("08:00");
  const [senderDisplayName, setSenderDisplayName] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [replyToDirty, setReplyToDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (!settings || initialized.current) return;
    setTimezone(settings.timezone || "Africa/Lagos");
    setDefaultReleaseTime(settings.defaultReleaseTime || "08:00");
    setSenderDisplayName(settings.commsSenderDisplayName || "");
    setReplyToEmail(settings.contactEmail || "");
    initialized.current = true;
  }, [settings]);

  useEffect(() => {
    if (!settings || replyToDirty) return;
    setReplyToEmail(settings.contactEmail || "");
  }, [settings, replyToDirty]);

  const timezoneOptions = useMemo(() => {
    const exists = COMMON_SCHOOL_TIMEZONES.some((entry) => entry.value === timezone);
    return exists
      ? COMMON_SCHOOL_TIMEZONES
      : [{ value: timezone, label: `${timezone} (Current)` }, ...COMMON_SCHOOL_TIMEZONES];
  }, [timezone]);

  const effectiveDisplayName =
    senderDisplayName.trim() || settings?.schoolName || "Your School";
  const effectiveFromPreview = settings?.configuredFromEmail
    ? `${effectiveDisplayName} <${settings.configuredFromEmail}>`
    : `${effectiveDisplayName} <not configured>`;
  const trimmedReplyTo = replyToEmail.trim();

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    setIsSaving(true);
    try {
      await updateComms({
        schoolId,
        timezone,
        defaultReleaseTime,
        commsSenderDisplayName: senderDisplayName.trim(),
        ...(replyToDirty ? { contactEmail: trimmedReplyTo } : {}),
      });
      setReplyToDirty(false);
      appToast.success("Communications settings saved", {
        description: `Timezone (${timezone}), default release time (${defaultReleaseTime}), and email sender details updated.`,
      });
    } catch (error) {
      appToast.error("Could not save communications settings", {
        description: getErrorMessage(error, "Verify the timezone, release time, and reply-to address."),
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (settings === undefined) {
    return (
      <section
        id="communications"
        className="scroll-mt-24 rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-xs"
      >
        <p role="status" className="text-sm text-ui-fg-muted">
          Loading communications settings...
        </p>
      </section>
    );
  }

  return (
    <section
      id="communications"
      aria-labelledby="communications-settings-heading"
      className="scroll-mt-24 rounded-2xl border border-ui-border bg-ui-surface p-6 shadow-xs space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-ui-fg-muted" aria-hidden="true" />
            <h2
              id="communications-settings-heading"
              className="text-base font-extrabold tracking-tight text-ui-fg"
            >
              Communications &amp; Email
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-ui-fg-muted max-w-2xl">
            Configure your school&apos;s timezone, default scheduled result release time, sender
            name, and parent reply-to inbox. Parent emails always link to the Family Portal without
            including scores, grades, or event titles.
          </p>
        </div>
        <Link
          href="/admin/communications"
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-ui-border bg-ui-surface px-3 py-1.5 text-xs font-semibold text-ui-fg transition hover:border-ui-border hover:bg-ui-surface-subtle hover:text-ui-fg"
        >
          <Send className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
          <span>Open Communications Outbox</span>
        </Link>
      </div>

      {!settings.emailConfigured && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-status-warning-border bg-status-warning-bg p-3.5 text-xs text-status-warning-fg"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" aria-hidden="true" />
          <div>
            <p className="font-bold">Platform email sending is not yet configured</p>
            <p className="mt-0.5 text-status-warning-fg">
              You can save your school&apos;s timezone and reply-to settings now. Outbound parent
              emails will start sending once the platform email environment is configured.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="comms-timezone"
              className="flex items-center gap-1.5 text-xs font-bold text-ui-fg"
            >
              <Globe className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
              <span>School timezone</span>
            </label>
            <select
              id="comms-timezone"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              disabled={!canEdit || isSaving}
              className="block min-h-11 w-full rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-sm font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
            >
              {timezoneOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-ui-fg-muted">
              Used for scheduled result releases and calendar event timestamps.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="comms-default-release-time"
              className="flex items-center gap-1.5 text-xs font-bold text-ui-fg"
            >
              <Clock className="h-3.5 w-3.5 text-ui-fg-muted" aria-hidden="true" />
              <span>Default result release time</span>
            </label>
            <input
              id="comms-default-release-time"
              type="time"
              value={defaultReleaseTime}
              onChange={(event) => setDefaultReleaseTime(event.target.value)}
              disabled={!canEdit || isSaving}
              required
              className="block min-h-11 w-full rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-sm font-medium text-ui-fg outline-none transition focus:border-ui-accent-fg disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
            />
            <p className="text-[11px] text-ui-fg-muted">
              Pre-fills the release scheduler (24-hour local school time, default 08:00).
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="comms-sender-display-name"
              className="block text-xs font-bold text-ui-fg"
            >
              Sender display name (optional)
            </label>
            <input
              id="comms-sender-display-name"
              type="text"
              maxLength={120}
              value={senderDisplayName}
              onChange={(event) => setSenderDisplayName(event.target.value)}
              disabled={!canEdit || isSaving}
              placeholder={settings.schoolName}
              className="block min-h-11 w-full rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-sm font-medium text-ui-fg outline-none transition placeholder:text-ui-fg-muted focus:border-ui-accent-fg disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
            />
            <p className="text-[11px] text-ui-fg-muted">
              Leave blank to display your school name ({settings.schoolName}).
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="comms-reply-to-email"
              className="block text-xs font-bold text-ui-fg"
            >
              Reply-To contact email
            </label>
            <input
              id="comms-reply-to-email"
              type="email"
              value={replyToEmail}
              onChange={(event) => {
                setReplyToEmail(event.target.value);
                setReplyToDirty(true);
              }}
              disabled={!canEdit || isSaving}
              placeholder="info@yourschool.com"
              className="block min-h-11 w-full rounded-xl border border-ui-border bg-ui-surface px-3 py-2 text-sm font-medium text-ui-fg outline-none transition placeholder:text-ui-fg-muted focus:border-ui-accent-fg disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
            />
            <p className="text-[11px] text-ui-fg-muted">
              Synced with your school&apos;s contact email. Parent replies go straight to this inbox.
            </p>
          </div>
        </div>

        {!trimmedReplyTo && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-fg" aria-hidden="true" />
            <span>
              No Reply-To email is set. Add your school&apos;s contact email so parent replies reach
              your office directly.
            </span>
          </div>
        )}

        {/* Live Sender Preview */}
        <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-4 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">
            Live sender preview
          </p>
          <p className="text-sm font-semibold text-ui-fg break-all">
            From: <span className="font-mono text-xs">{effectiveFromPreview}</span>
          </p>
          <p className="text-sm font-semibold text-ui-fg break-all">
            Reply-To:{" "}
            <span className="font-mono text-xs">
              {trimmedReplyTo || "Not set (replies will not route to a school inbox)"}
            </span>
          </p>
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-ui-accent px-4 py-2 text-sm font-semibold text-ui-accent-contrast shadow-xs transition hover:brightness-95 disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>Save communications settings</span>
                </>
              )}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
