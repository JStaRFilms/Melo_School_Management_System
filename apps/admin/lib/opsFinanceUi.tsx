"use client";

import { useRef, useState } from "react";
import { useConvexConnectionState } from "convex/react";
import { formatMoneyMajor } from "@school/shared/format";
import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";

export const formatNaira = (minor: number) => formatMoneyMajor(minor / 100, "NGN");

export function parseNaira(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
}

export function useOpsConfirmation<Args extends object, Impact>({
  preview,
  commit,
  onConfirm,
  block,
}: {
  preview: (args: Args) => Promise<Impact>;
  commit: (args: Args & { idempotencyKey: string }, impact: Impact) => Promise<unknown>;
  onConfirm: (args: Args) => void;
  block?: (impact: Impact) => string | null;
}) {
  const { isWebSocketConnected } = useConvexConnectionState();
  const [review, setReview] = useState<{ args: Args; impact: Impact; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const blocked = review ? block?.(review.impact) : null;

  async function prepare(args: Args) {
    if (lock.current || review || !isWebSocketConnected) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const impact = await preview(args);
      setReview({ args, impact, key: crypto.randomUUID() });
    } catch {
      setError("Couldn’t check these details. Check your entries and try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function confirm() {
    if (lock.current || !review || blocked || !isWebSocketConnected) return;
    lock.current = true;
    setBusy(true);
    setAttempted(true);
    setError("");
    try {
      await commit({ ...review.args, idempotencyKey: review.key }, review.impact);
      onConfirm(review.args);
    } catch {
      setError("Couldn’t confirm the change. Try again here, or close and check the list before starting over.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return {
    review, busy, prepare, confirm, setError, canEdit: !attempted && !busy,
    disabled: busy || !isWebSocketConnected || Boolean(blocked),
    message: blocked || error || (!isWebSocketConnected ? "You’re disconnected. Reconnect to continue." : ""),
    edit: () => { if (!attempted && !lock.current) { setReview(null); setError(""); } },
  };
}

export function OpsReviewActions({ label, busy, disabled, canEdit, onEdit, onConfirm }: {
  label: string;
  busy: boolean;
  disabled: boolean;
  canEdit: boolean;
  onEdit: () => void;
  onConfirm: () => void;
}) {
  return <div className="flex flex-wrap gap-2">
    {canEdit && <button type="button" className={workspaceControlClass} onClick={onEdit}>Back to details</button>}
    <button type="button" className={workspacePrimaryClass} disabled={disabled} onClick={onConfirm}>
      {busy ? "Waiting for confirmation…" : label}
    </button>
  </div>;
}
