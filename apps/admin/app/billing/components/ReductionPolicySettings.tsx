import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";

const approvals = api.functions.billingApprovals;
type Policy = FunctionReturnType<typeof approvals.getInvoiceReductionPolicy>;

export function ReductionPolicySettings({ schoolId, policy }: { schoolId: Id<"schools">; policy: Policy }) {
  const client = useConvex();
  const save = useMutation(approvals.saveInvoiceReductionPolicy);
  const [enabled, setEnabled] = useState(policy.directEnabled);
  const [cap, setCap] = useState(policy.directCapMinor === undefined ? "" : (policy.directCapMinor / 100).toFixed(2));
  const [review, setReview] = useState<{ key: string; version: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const running = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || saved) return;
    const parsed = cap.trim() ? parseBillingMinor(cap) : null;
    if ((enabled || cap.trim()) && parsed === null) { setError("Enter a positive cap in naira."); return; }
    const args = { schoolId, directEnabled: enabled, directCapMinor: parsed ?? undefined, expectedRevision: review?.version ?? policy.revision };
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (review) {
        await save({ ...args, idempotencyKey: review.key });
        setSaved(true);
      } else {
        await client.query(approvals.previewInvoiceReductionPolicy, args);
        setReview({ version: args.expectedRevision, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The settings weren't confirmed. Check the cap before trying again."));
    } finally { running.current = false; setBusy(false); }
  }

  return <WorkspaceDetail title="Direct apply for fee reductions" description="Only the school proprietor can apply a reduction without a separate approver. Above the cap, another staff member must approve it.">
    <form className="mt-3 grid gap-2" onSubmit={submit}>
      {saved ? <p role="status">Direct apply settings saved.</p> : review ? <p className="text-sm">
        {enabled && parseBillingMinor(cap) ? `Enable direct apply up to ${formatBillingMinor(parseBillingMinor(cap) ?? 0, "NGN")} per reduction.` : "Turn off direct apply. All reductions will require a separate approver."}
      </p> : <fieldset disabled={busy} className="grid min-w-0 gap-2">
        <label className="grid gap-1 text-xs font-extrabold">Cap per reduction (NGN)<input className={workspaceInputClass} inputMode="decimal" value={cap} onChange={event => setCap(event.target.value)} /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enable direct apply</label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {!saved && <div className="flex flex-wrap gap-2">
        <button type="submit" className={workspacePrimaryClass} disabled={busy}>{busy ? "Please wait…" : review ? (enabled ? "Save and enable" : "Save settings") : "Review settings"}</button>
        {review && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setError(""); }}>Edit settings</button>}
      </div>}
    </form>
  </WorkspaceDetail>;
}
