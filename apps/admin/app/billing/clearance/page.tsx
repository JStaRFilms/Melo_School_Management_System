"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { MetricCard, PageHeader, StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceContentClass,
  workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";

const clearance = api.functions.feeClearance;
const reports = api.functions.billingCollections;
type Policy = FunctionReturnType<typeof clearance.getFeeClearancePolicy>;
type Preview = FunctionReturnType<typeof clearance.previewSaveFeeClearancePolicy>;
type Scope = { schoolId: Id<"schools">; termId: Id<"academicTerms"> };
type Draft = { expectedVersion: number; enabled: boolean; rows: { effectiveOn: string; percent: string }[] };
const dateFormatter = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "UTC" });
const formatDate = (date: string) => dateFormatter.format(new Date(`${date}T00:00:00Z`));

export default function FeeClearancePage() {
  const { workspaceAccess } = useAuth();
  const access = workspaceAccess?.state === "ready" ? workspaceAccess : undefined;
  const schoolId = access?.effectiveCapabilities.includes("finance.reports.view") ? access.branch.schoolId as Id<"schools"> : undefined;
  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Finance / Clearance" title="Fee clearance policy"
      description="Set the minimum share of term fees students must pay by each milestone." />
    <p className="text-sm text-ui-fg-muted">Gate staff see only Cleared or Hold. A Hold calls for review by Accounts. It does not stop entry, attendance recording or exams.</p>
    {schoolId ? <ClearanceTerms key={schoolId} schoolId={schoolId}
      canEdit={access?.effectiveCapabilities.includes("finance.fee_plans.manage") ?? false} />
      : <p role="status">{workspaceAccess ? "You don’t have access to fee clearance for this school." : "Checking access…"}</p>}
  </div>;
}

function ClearanceTerms({ schoolId, canEdit }: { schoolId: Scope["schoolId"]; canEdit: boolean }) {
  const periods = useQuery(reports.listCollectionTerms, { schoolId });
  const [picked, setPicked] = useState("");
  const term = periods?.terms.find(item => item.termId === picked) ?? periods?.terms.find(item => item.active) ?? periods?.terms[0];
  if (!periods) return <p role="status">Loading terms…</p>;
  if (!term) return <p>No academic terms are available.</p>;
  return <>
    <label className="grid max-w-md gap-1 text-sm font-semibold">Term
      <select className={workspaceInputClass} value={term.termId} onChange={event => setPicked(event.currentTarget.value)}>
        {periods.terms.map(item => <option key={item.termId} value={item.termId}>{item.termName} · {item.sessionName}</option>)}
      </select>
    </label>
    <TermClearance key={term.termId} scope={{ schoolId, termId: term.termId }} canEdit={canEdit} />
  </>;
}

function TermClearance({ scope, canEdit }: { scope: Scope; canEdit: boolean }) {
  const policy = useQuery(clearance.getFeeClearancePolicy, scope);
  const [asOf, setAsOf] = useState(Date.now);
  const overview = useQuery(clearance.getTermClearanceOverview, { ...scope, asOf });
  const nextAt = overview?.nextAt;
  useEffect(() => {
    if (!nextAt) return;
    const refresh = () => { if (Date.now() >= nextAt) setAsOf(Date.now()); };
    const timer = window.setTimeout(() => setAsOf(Date.now()), Math.min(2_147_483_647, Math.max(0, nextAt - Date.now())));
    window.addEventListener("focus", refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", refresh); };
  }, [nextAt, asOf]);
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <WorkspacePanel title="Milestones" description="Each milestone starts at midnight West Africa Time (WAT).">
      {policy ? <PolicySchedule scope={scope} policy={policy} canEdit={canEdit} /> : <p className="p-4" role="status">Loading policy…</p>}
    </WorkspacePanel>
    <WorkspacePanel title="Clearance progress" description="Current roster, evaluated against this term’s fees.">
      <div className="space-y-3 p-4 text-sm">
        {!overview ? <p role="status">Loading clearance counts…</p> : <>
          <p>{overview.current ? <>In effect: <strong>{overview.current.minimumPercent}%</strong> since {formatDate(overview.current.effectiveOn)}</> : "No milestone is in effect."}</p>
          {overview.next && <p>Next: <strong>{overview.next.minimumPercent}%</strong> from {formatDate(overview.next.effectiveOn)}</p>}
          {overview.counts ? <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            <MetricCard compact label="Cleared" value={String(overview.counts.cleared)} />
            <MetricCard compact label="Hold" value={String(overview.counts.hold)} />
            <MetricCard compact label="No net fees" value={String(overview.counts.exempt)} />
          </div> : <p>The roster or billing records exceed the limit for complete counts.</p>}
        </>}
      </div>
    </WorkspacePanel>
  </div>;
}

function PolicySchedule({ scope, policy, canEdit }: { scope: Scope; policy: Policy; canEdit: boolean }) {
  const client = useConvex();
  const save = useMutation(clearance.saveFeeClearancePolicy);
  const [draft, setDraft] = useState<Draft>();
  const [review, setReview] = useState<{ preview: Preview; idempotencyKey: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const closed = draft && draft.expectedVersion !== policy.version && !review;

  function startEditing() {
    setDraft({ expectedVersion: policy.version, enabled: policy.enabled,
      rows: policy.milestones.map(row => ({ effectiveOn: row.effectiveOn, percent: String(row.minimumPercent) })) });
    setError("");
    setSaved(false);
  }

  async function previewSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const milestones = draft.rows.map(row => ({ effectiveOn: row.effectiveOn, minimumPercent: Number(row.percent) }));
      const preview = await client.query(clearance.previewSaveFeeClearancePolicy, {
        ...scope, expectedVersion: draft.expectedVersion, enabled: draft.enabled, milestones,
      });
      setReview({ preview, idempotencyKey: crypto.randomUUID() });
    } catch (failure) {
      setError(failure instanceof ConvexError && typeof failure.data === "string" ? failure.data : "Couldn’t review the schedule. Try again.");
    } finally { setBusy(false); }
  }

  async function confirmSchedule() {
    if (!review || !draft || busy) return;
    const { enabled, milestones, confirmation } = review.preview;
    setBusy(true);
    setError("");
    try {
      await save({ ...scope, expectedVersion: draft.expectedVersion, enabled, milestones, confirmation, idempotencyKey: review.idempotencyKey });
      setReview(undefined);
      setDraft(undefined);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof ConvexError && typeof failure.data === "string" ? failure.data : "Couldn’t confirm the save. Retry to check whether it went through.");
    } finally { setBusy(false); }
  }

  return <div className="space-y-3 p-4 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge label={policy.enabled ? "Enabled" : "Not enabled"} tone={policy.enabled ? "success" : "neutral"} />
      {policy.version > 0 && <span className="text-ui-fg-muted">Version {policy.version}</span>}
    </div>
    {saved && <p role="status">Fee clearance policy saved.</p>}
    {error && !review && <p role="alert" className="text-status-error-fg">{error}</p>}
    {!draft || !canEdit ? <>
      <MilestoneList milestones={policy.milestones} />
      {canEdit && <button className={workspaceControlClass} type="button" onClick={startEditing}>Edit schedule</button>}
    </> : closed ? <>
      <p role="alert">The saved policy has changed. Reload the schedule before editing.</p>
      <button className={workspaceControlClass} type="button" onClick={startEditing}>Reload schedule</button>
    </> : <form onSubmit={previewSchedule} className="space-y-3">
      <fieldset disabled={busy || Boolean(review)} className="space-y-3">
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={draft.enabled}
          onChange={event => setDraft({ ...draft, enabled: event.currentTarget.checked })} /> Enable fee clearance</label>
        {draft.rows.map((row, index) => <div key={index} className="flex flex-wrap items-end gap-2 border-b border-ui-border pb-2">
          <label className="grid gap-1">{`Milestone ${index + 1} date`}<input type="date" required className={workspaceInputClass} value={row.effectiveOn}
            onChange={event => { const effectiveOn = event.currentTarget.value; setDraft({ ...draft, rows: draft.rows.map((item, i) => i === index ? { ...item, effectiveOn } : item) }); }} /></label>
          <label className="grid gap-1">{`Minimum paid ${index + 1} (%)`}<input type="number" required min={0} max={100} step={1} className={`${workspaceInputClass} max-w-36`} value={row.percent}
            onChange={event => { const percent = event.currentTarget.value; setDraft({ ...draft, rows: draft.rows.map((item, i) => i === index ? { ...item, percent } : item) }); }} /></label>
          <button type="button" aria-label={`Remove milestone ${index + 1}`} className={workspaceControlClass}
            onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, i) => i !== index) })}>Remove</button>
        </div>)}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspaceControlClass} disabled={draft.rows.length >= 12}
            onClick={() => setDraft({ ...draft, rows: [...draft.rows, { effectiveOn: "", percent: "" }] })}>Add milestone</button>
          <button type="submit" className={workspacePrimaryClass}>{busy ? "Reviewing…" : "Review changes"}</button>
          <button type="button" className={workspaceControlClass} onClick={() => { setDraft(undefined); setError(""); }}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {review && canEdit && <WorkspaceDialog title="Review fee clearance policy"
      description={review.preview.enabled ? "Gate will use this schedule when this term is active." : "Gate will not apply milestones for this term."}
      closeDisabled={busy} onClose={() => { setReview(undefined); setError(""); }}>
      <MilestoneList milestones={review.preview.milestones} />
      {error && <p role="alert" className="mt-3 text-status-error-fg">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={workspacePrimaryClass} onClick={confirmSchedule}>{busy ? "Saving…" : "Save policy"}</button>
        <button type="button" disabled={busy} className={workspaceControlClass} onClick={() => { setReview(undefined); setError(""); }}>Back to editing</button>
      </div>
    </WorkspaceDialog>}
  </div>;
}

function MilestoneList({ milestones }: { milestones: Policy["milestones"] }) {
  if (!milestones.length) return <p className="text-ui-fg-muted">No milestones set.</p>;
  return <ol className="divide-y divide-ui-border">
    {milestones.map(row => <li key={row.effectiveOn} className="flex flex-wrap justify-between gap-2 py-2">
      <time dateTime={row.effectiveOn}>{formatDate(row.effectiveOn)}</time><strong>{row.minimumPercent}% minimum paid</strong>
    </li>)}
  </ol>;
}
