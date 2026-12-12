import { useRef, useState, type FormEvent } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { ReductionFeeChoices, reductionCategories, type ReductionCategory } from "./WaiverRequest";
import { WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatBillingMinor, parseBillingMinor } from "../utils";

const approvals = api.functions.billingApprovals;
type Policy = NonNullable<FunctionReturnType<typeof approvals.getInvoiceReductionPolicy>>;
const thresholds = [2, 3, 4, 5] as const;
const field = "grid gap-1 text-xs font-extrabold";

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
        appToast.success(enabled ? "Direct apply enabled" : "Direct apply turned off");
      } else {
        await client.query(approvals.previewInvoiceReductionPolicy, { ...args, asOf: Date.now() });
        setReview({ version: args.expectedRevision, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The settings weren't confirmed. Check the cap before trying again."));
    } finally { running.current = false; setBusy(false); }
  }

  return <section id="direct-apply" tabIndex={-1}><WorkspaceDetail title="Direct apply for fee reductions" description="Only the school proprietor can apply a reduction without a separate approver. Above the cap, another staff member must approve it.">
    <form className="mt-3 grid gap-2" onSubmit={submit}>
      {saved ? <p className="text-sm">{enabled ? "Direct apply is on." : "Direct apply is off. Reductions need a separate approver."}</p> : review ? <p className="text-sm">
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
  </WorkspaceDetail></section>;
}

export function SiblingPolicySettings({ schoolId, policy }: { schoolId: Id<"schools">; policy: Policy }) {
  const client = useConvex();
  const save = useMutation(approvals.saveInvoiceReductionPolicy);
  const [rates, setRates] = useState<Partial<Record<(typeof thresholds)[number], string>>>(() => Object.fromEntries(
    (policy.sibling?.tiers ?? []).map(tier => [tier.minimumChildren, String(tier.rateBps / 100)])));
  const [categories, setCategories] = useState<ReductionCategory[]>(policy.sibling?.categories ?? [...reductionCategories]);
  const [scope, setScope] = useState(policy.sibling?.scope ?? "student");
  const [date, setDate] = useState("");
  const [review, setReview] = useState<{ key: string; version: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const formatDate = (time: number) => new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(time);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const tiers = [];
    for (const minimumChildren of thresholds) {
      const value = rates[minimumChildren]?.trim();
      if (!value) continue;
      const rateBps = parseBillingMinor(value);
      if (!rateBps || rateBps > 10_000) { setError("Enter rates above 0 and no higher than 100%, with up to two decimals."); return; }
      tiers.push({ minimumChildren, rateBps });
    }
    const effectiveAt = Date.parse(`${date}T00:00:00+01:00`);
    if (!tiers.length || !categories.length || !Number.isFinite(effectiveAt)) {
      setError("Set at least one rate, choose the fees and enter an effective date."); return;
    }
    const args = { schoolId, expectedRevision: review?.version ?? policy.revision,
      directEnabled: policy.directEnabled, directCapMinor: policy.directCapMinor, sibling: { scope, tiers, categories, effectiveAt } };
    running.current = true;
    setBusy(true);
    setError("");
    try {
      if (review) {
        await save({ ...args, idempotencyKey: review.key });
        appToast.success("Sibling discount rule saved");
        setReview(undefined);
        setDate("");
      } else {
        await client.query(approvals.previewInvoiceReductionPolicy, { ...args, asOf: Date.now() });
        setReview({ version: args.expectedRevision, key: crypto.randomUUID() });
      }
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause, "The sibling discount rule wasn't confirmed."));
    } finally { running.current = false; setBusy(false); }
  }

  return <WorkspaceDetail title="Sibling discount" description="The highest qualifying rate applies. Rates do not add up, and saving a rule does not change existing invoices.">
    {policy.sibling && <p className="text-sm text-ui-fg-muted">Latest rule takes effect {formatDate(policy.sibling.effectiveAt)}.</p>}
    <form className="mt-3 grid gap-3" onSubmit={submit}>
      {review ? <WorkspaceDetail title="Review sibling discount" rows={[
        ["Apply to", scope === "family" ? "The family's eligible fees" : "Each eligible student's bill"],
        ...thresholds.filter(count => rates[count]?.trim()).map<[string, string]>(count => [`${count}${count === 5 ? "+" : ""} enrolled children`, `${rates[count]}%`]),
        ["School fees included", categories.join(", ")], ["Effective date", date],
      ]} /> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <div className="grid grid-cols-2 gap-2">{thresholds.map(count => <label key={count} className={field}>{count}{count === 5 ? "+" : ""} enrolled children (%)
          <input className={workspaceInputClass} inputMode="decimal" value={rates[count] ?? ""} onChange={event => setRates(current => ({ ...current, [count]: event.target.value }))} />
        </label>)}</div>
        <label className={field}>Apply to<select className={workspaceInputClass} value={scope} onChange={event => setScope(event.target.value === "family" ? "family" : "student")}>
          <option value="student">Each eligible student&apos;s bill</option><option value="family">The family&apos;s eligible fees</option>
        </select></label>
        <p className="text-xs text-ui-fg-muted">{scope === "family" ? "Round once and split the discount across existing invoices." : "Round each invoice's discount separately."}</p>
        <ReductionFeeChoices value={categories} onChange={setCategories} />
        <label className={field}>Effective date<input type="date" className={workspaceInputClass} value={date} required onChange={event => setDate(event.target.value)} /></label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={workspacePrimaryClass} disabled={busy}>{busy ? "Please wait…" : review ? "Save rule" : "Review rule"}</button>
        {review && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => { setReview(undefined); setError(""); }}>Edit rule</button>}
      </div>
    </form>
  </WorkspaceDetail>;
}
