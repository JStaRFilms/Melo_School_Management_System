"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { WorkspaceDetail, workspaceControlClass } from "@school/ui";

const billing = api.functions.billingNotices;

export function BillingEmailSettings({ schoolId, connected }: { schoolId: Id<"schools">; connected: boolean }) {
  const settings = useQuery(billing.getBillingEmailSettings, { schoolId });
  const save = useMutation(billing.saveBillingEmailSettings);
  const [saving, setSaving] = useState(false);

  async function toggle() {
    if (!settings || saving || !connected) return;
    setSaving(true);
    try {
      const saved = await save({ schoolId, enabled: !settings.billingEmailsEnabled, expectedRevision: settings.revision });
      appToast.success(saved.billingEmailsEnabled
        ? saved.paused ? "Setting saved. Sending is still paused." : "Billing emails turned on"
        : "Billing emails turned off");
    } catch (error) {
      appToast.error(getUserFacingErrorMessage(error, "Couldn’t confirm the change to billing emails. Check the current setting before trying again."));
    } finally {
      setSaving(false);
    }
  }

  return <WorkspaceDetail title="Billing email notifications"
    description="Let staff send bill updates and fee reminders after reviewing them. Guardians can turn these emails off in Family Portal. Bills and payment details stay in the portal.">
    {!settings ? <p role="status" className="text-sm text-ui-fg-muted">Loading billing email settings…</p> : <>
      <button type="button" role="switch" aria-label="Billing email notifications" aria-checked={settings.billingEmailsEnabled}
        className={workspaceControlClass} disabled={saving || !connected} onClick={() => void toggle()}>
        {saving ? "Saving…" : settings.billingEmailsEnabled ? "On" : "Off"}
      </button>
      {settings.paused && <p role="status" className="text-sm text-ui-fg-muted">Sending is paused for all schools.</p>}
    </>}
    {!connected && <p role="status" className="text-sm text-ui-fg-muted">Reconnect to change this setting.</p>}
  </WorkspaceDetail>;
}
