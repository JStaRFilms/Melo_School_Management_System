"use client";

import { useState, type FormEvent } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, WorkspacePanel, WorkspaceRecordCell, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { commercialError } from "./display";

const actions = api.functions.academic.paystackSettlementSync;
const statusLabel = { pending_clearing: "Pending clearing", settled: "Settled", held_dispute: "Held for dispute", failed: "Failed" };
const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "UTC" });
type Review = FunctionReturnType<typeof actions.previewSettlementSync> & { idempotencyKey: string };

export function SettlementSync({ schoolId }: { schoolId: Id<"schools"> }) {
  const previewSync = useAction(actions.previewSettlementSync);
  const sync = useAction(actions.syncSettlements);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState<"preview" | "sync">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function resetReview() {
    setReview(undefined);
    setError("");
    setNotice("");
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetReview();
    setBusy("preview");
    try {
      const result = await previewSync({ schoolId, from, to });
      setReview({ ...result, idempotencyKey: crypto.randomUUID() });
    } catch (error) {
      setError(commercialError(error, "Could not check Paystack settlements."));
    } finally {
      setBusy(undefined);
    }
  }

  async function apply() {
    if (!review) return;
    setBusy("sync");
    setError("");
    try {
      const result = await sync({ schoolId, from, to, idempotencyKey: review.idempotencyKey, previewFingerprint: review.previewFingerprint });
      setReview(undefined);
      setNotice(`Sync complete. ${result.updated} of ${result.matched} matched records updated.`);
    } catch (error) {
      setError(commercialError(error, "Could not confirm the sync. Try again with the same preview."));
    } finally {
      setBusy(undefined);
    }
  }

  const changes = review?.matches.filter(match => match.willUpdate) ?? [];
  return <WorkspacePanel title="Paystack settlements" description="Check live Melo split payouts for this school. Test payments and school-owned merchant accounts are not included.">
    <form className="flex flex-wrap items-end gap-2" onSubmit={preview}>
      <label className="grid gap-1 text-sm font-bold">From (UTC)<input type="date" className={workspaceInputClass} required disabled={!!busy} value={from} onChange={event => { setFrom(event.target.value); resetReview(); }} /></label>
      <label className="grid gap-1 text-sm font-bold">To (UTC)<input type="date" className={workspaceInputClass} required disabled={!!busy} min={from || undefined} value={to} onChange={event => { setTo(event.target.value); resetReview(); }} /></label>
      <button type="submit" className={workspaceControlClass} disabled={!!busy}>Preview updates</button>
    </form>
    {busy && <p role="status" className="mt-2 text-sm">{busy === "preview" ? "Checking Paystack…" : "Checking again and applying updates…"}</p>}
    {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
    {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
    {review && <div className="mt-3 grid gap-2">
      {!review.hasSubaccounts ? <p role="status" className="text-sm">No live Melo payout account was found for this school.</p> : changes.length === 0 ?
        <p role="status" className="text-sm">No updates found. Records without verified batch evidence stay unchanged.</p> : <>
          <WorkspaceDetail title="Proposed updates" description={`${changes.length} records to update. No records have changed yet.`}
            rows={changes.map(match => [match.transactionRef, <WorkspaceRecordCell key={match.id}
              value={`${statusLabel[match.previousStatus]} → ${statusLabel[match.status]}`}
              detail={`Paystack batch ${match.batchReference} · ${date.format(match.payoutDate)} (UTC)`} />])} />
          <div><button type="button" className={workspacePrimaryClass} disabled={!!busy} onClick={apply}>Apply settlement updates</button></div>
        </>}
    </div>}
  </WorkspacePanel>;
}
