"use client";

import { useRef, useState } from "react";
import { useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDialog, WorkspacePanel } from "@school/ui";

const preferences = api.functions.guardianBillingEmail;
type SaveChoice = FunctionArgs<typeof preferences.setOwnBillingEmailChoice>;
const categories = {
  new_bill: { label: "Bill updates", detail: "An email when the school issues or cancels a bill.", consequence: "when the school issues or cancels a bill" },
  fee_reminder: { label: "Fee reminders", detail: "An email if the school sends a reminder about unpaid fees.", consequence: "reminding you about unpaid school fees" },
  school_contributions: { label: "School contributions", detail: "An email about a school contribution.", consequence: "about school contributions" },
} as const;
const control = "min-h-11 rounded-lg border border-ui-border px-3 text-sm font-semibold text-ui-accent-fg hover:bg-ui-surface-subtle disabled:opacity-50";

export function EmailChoices({ school }: { school: { schoolId: Id<"schools">; name: string } }) {
  const result = useQuery(preferences.getOwnBillingEmailChoices, { schoolId: school.schoolId });
  const save = useMutation(preferences.setOwnBillingEmailChoice);
  const { isWebSocketConnected } = useConvexConnectionState();
  const [confirmOff, setConfirmOff] = useState<{ category: SaveChoice["category"]; reviewedVersion: string }>();
  const [retry, setRetry] = useState<SaveChoice>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);

  function dismiss() {
    setConfirmOff(undefined);
    trigger.current?.focus();
  }

  async function submit(attempt: SaveChoice) {
    if (inFlight.current || !isWebSocketConnected) return;
    inFlight.current = true;
    setSaving(true);
    setMessage("");
    try {
      await save(attempt);
      setRetry(undefined);
      setMessage("Email preference saved.");
    } catch (error) {
      setRetry(error instanceof ConvexError ? undefined : attempt);
      setMessage(error instanceof ConvexError ? "Couldn’t save this choice. Check the current setting before trying again." : "Couldn’t confirm the save. Retry to check the same choice.");
    } finally {
      inFlight.current = false;
      setSaving(false);
      setConfirmOff(undefined);
    }
  }

  const newAttempt = (category: SaveChoice["category"], enabled: boolean, reviewedVersion: string) =>
    submit({ schoolId: school.schoolId, category, enabled, reviewedVersion, idempotencyKey: crypto.randomUUID() });

  return <WorkspacePanel title="Billing and fee reminder emails">
    {!result ? <p role="status" className="px-4 py-3 text-sm text-ui-fg-muted">{result === undefined ? "Loading your choices…" : "Email preferences are unavailable for this school."}</p> : <>
      {!result.deliveryEnabled && <p className="px-4 py-3 text-sm text-ui-fg-muted">Billing emails from this school are off or paused. You can still save your choices.</p>}
      {!result.canSave && <p className="px-4 py-3 text-sm text-ui-fg-muted">Your email address couldn’t be confirmed. Billing emails are off for this address.</p>}
      {!isWebSocketConnected && <p role="status" className="px-4 py-3 text-sm text-ui-fg-muted">You’re offline. Reconnect to save an email preference.</p>}
      <ul className="divide-y divide-ui-border">
        {result.choices.map(({ category, enabled, reviewedVersion }) => <li key={category} className="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
          <div>
            <p className="text-sm font-semibold">{categories[category].label}</p>
            <p className="text-sm text-ui-fg-muted">{categories[category].detail}</p>
          </div>
          <button type="button" role="switch" aria-label={categories[category].label} aria-checked={enabled}
            className={`${control} min-w-14 ${enabled ? "bg-ui-surface-subtle" : ""}`} disabled={!isWebSocketConnected || !result.canSave || saving || !!retry}
            onClick={event => {
              if (enabled) {
                trigger.current = event.currentTarget;
                setConfirmOff({ category, reviewedVersion });
              } else void newAttempt(category, true, reviewedVersion);
            }}>{enabled ? "On" : "Off"}</button>
        </li>)}
      </ul>
      {(message || retry) && <div className="border-t border-ui-border px-4 py-3 sm:px-5">
        <p role="status" className="text-sm text-ui-fg-muted">{message}</p>
        {retry && <button type="button" className={control} disabled={saving || !isWebSocketConnected} onClick={() => void submit(retry)}>Retry save</button>}
      </div>}
    </>}
    {confirmOff && <WorkspaceDialog title={`Turn off ${categories[confirmOff.category].label.toLowerCase()}?`}
      description={`${school.name} · Your account`} onClose={dismiss} closeDisabled={saving}>
      <p className="text-sm">You won’t get emails from {school.name} {categories[confirmOff.category].consequence}.</p>
      <p className="mt-2 text-sm text-ui-fg-muted">Bills and receipts stay in Billing. You can turn these emails back on anytime.</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" autoFocus className={control} disabled={saving} onClick={event => { event.currentTarget.closest("dialog")?.close(); dismiss(); }}>Keep emails on</button>
        <button type="button" className={`${control} border-status-error-fg text-status-error-fg`} disabled={saving || !isWebSocketConnected}
          onClick={() => void newAttempt(confirmOff.category, false, confirmOff.reviewedVersion)}>{saving ? "Saving…" : "Turn off"}</button>
      </div>
    </WorkspaceDialog>}
  </WorkspacePanel>;
}
