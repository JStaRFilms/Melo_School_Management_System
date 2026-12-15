"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { PageHeader, StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceContentClass,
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
    {!schoolId && <PageHeader tone="first-bell" eyebrow="Finance / Fee clearance" title="Fee clearance" />}
    {schoolId ? <ClearanceTerms key={schoolId} schoolId={schoolId}
      canEdit={access?.effectiveCapabilities.includes("finance.fee_plans.manage") ?? false} />
      : <p role="status">{workspaceAccess ? "You don’t have access to fee clearance for this school." : "Checking access…"}</p>}
  </div>;
}

function ClearanceTerms({ schoolId, canEdit }: { schoolId: Scope["schoolId"]; canEdit: boolean }) {
  const periods = useQuery(reports.listCollectionTerms, { schoolId });
  const [picked, setPicked] = useState("");
  const term = periods?.terms.find(item => item.termId === picked) ?? periods?.terms.find(item => item.active) ?? periods?.terms[0];
  if (!term) return <>
    <PageHeader tone="first-bell" eyebrow="Finance / Fee clearance" title="Fee clearance" />
    <p role="status">{periods ? "No academic terms are available." : "Loading terms…"}</p>
  </>;
  return <>
    <TermClearance key={term.termId} scope={{ schoolId, termId: term.termId }} canEdit={canEdit}
      termLabel={`${term.termName} · ${term.sessionName}`} termPicker={<label className="grid w-full max-w-md gap-1 text-sm font-semibold">Term
      <select className={workspaceInputClass} value={term.termId} onChange={event => setPicked(event.currentTarget.value)}>
        {periods?.terms.map(item => <option key={item.termId} value={item.termId}>{item.termName} · {item.sessionName}</option>)}
      </select>
    </label>} />
  </>;
}

function TermClearance({ scope, canEdit, termLabel, termPicker }: {
  scope: Scope; canEdit: boolean; termLabel: string; termPicker: React.ReactNode;
}) {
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
  if (!policy) return <><PageHeader tone="first-bell" eyebrow="Finance / Fee clearance" title="Fee clearance" actions={termPicker} /><p role="status">Loading policy…</p></>;
  return <PolicySchedule scope={scope} policy={policy} canEdit={canEdit} termLabel={termLabel} termPicker={termPicker} overview={overview} />;
}

function ClearanceToday({ overview }: { overview: FunctionReturnType<typeof clearance.getTermClearanceOverview> | undefined }) {
  return <WorkspacePanel compact eyebrow="Current policy" title="Clearance today">
    <div className="space-y-4 p-4 text-sm">
      {!overview ? <p role="status">Loading clearance counts…</p> : <>
        <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-4">
          {overview.current ? <>
            <StatusBadge label="In effect" tone="success" />
            <p className="mt-1 text-3xl font-extrabold tabular-nums">{overview.current.minimumPercent}%</p>
            <p className="text-ui-fg-muted">Minimum paid since {formatDate(overview.current.effectiveOn)}</p>
          </> : <p>No milestone is in effect.</p>}
        </div>
        <div>
          <h3 className="font-semibold">Student counts</h3>
          <p className="text-ui-fg-muted">Current roster · This term’s fees</p>
          {overview.counts ? <dl className="mt-2 grid gap-2 min-[380px]:grid-cols-3">
            {([
              ["Cleared", overview.counts.cleared, "success"], ["Hold", overview.counts.hold, "warning"],
              ["No net fees", overview.counts.exempt, "neutral"],
            ] as const).map(([label, count, tone]) => <div key={label} className="flex flex-col-reverse items-start gap-1 rounded-lg border border-ui-border p-2">
              <dt><StatusBadge label={label} tone={tone} /></dt><dd className="text-xl font-extrabold tabular-nums">{count}</dd>
            </div>)}
          </dl> : <p className="mt-2">Student counts aren’t available for this term.</p>}
        </div>
      </>}
      <p className="border-t border-ui-border pt-3 text-ui-fg-muted">Refer students on Hold to Accounts. A Hold does not stop entry, attendance recording or exams.</p>
    </div>
  </WorkspacePanel>;
}

function PolicySchedule({ scope, policy, canEdit, termLabel, termPicker, overview }: {
  scope: Scope; policy: Policy; canEdit: boolean; termLabel: string; termPicker: React.ReactNode;
  overview: FunctionReturnType<typeof clearance.getTermClearanceOverview> | undefined;
}) {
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

  if (!draft || !canEdit) return <>
    <PageHeader tone="first-bell" eyebrow="Finance / Fee clearance" title="Fee clearance" actions={termPicker} />
    {saved && <p role="status">Fee clearance policy saved.</p>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <WorkspacePanel headingTone="hero" eyebrow="Saved policy" title="Milestone schedule">
        <div className="space-y-4 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-ui-fg-muted">
            <StatusBadge label={policy.enabled ? "Enabled" : "Not enabled"} tone={policy.enabled ? "success" : "neutral"} />
            Each milestone starts at midnight WAT.
          </div>
          <MilestoneList milestones={policy.milestones} current={overview?.current?.effectiveOn} next={overview?.next?.effectiveOn} />
        </div>
        {canEdit && <div className="flex justify-end border-t border-ui-border px-4 py-3">
          <button className={workspacePrimaryClass} type="button" onClick={startEditing}>Edit schedule</button>
        </div>}
      </WorkspacePanel>
      <ClearanceToday overview={overview} />
    </div>
  </>;

  return <>
    <PageHeader tone="first-bell" eyebrow="Finance / Fee clearance" title="Edit schedule" description={termLabel} />
    <WorkspacePanel eyebrow="Draft changes" title="Milestone schedule" description="Each milestone starts at midnight WAT.">
      <div className="space-y-3 p-4 text-sm">
        {error && !review && <p role="alert" className="text-status-error-fg">{error}</p>}
        {closed ? <>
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
            </div>
            <p className="text-ui-fg-muted">The saved schedule stays in effect until changes are saved.</p>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={workspacePrimaryClass}>{busy ? "Reviewing…" : "Review changes"}</button>
            </div>
          </fieldset>
        </form>}
        <button type="button" disabled={busy || Boolean(review)} className={workspaceControlClass}
          onClick={() => { setDraft(undefined); setError(""); }}>Cancel</button>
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
      </div>
    </WorkspacePanel>
  </>;
}

function MilestoneList({ milestones, current, next }: {
  milestones: Policy["milestones"]; current?: string; next?: string;
}) {
  if (!milestones.length) return <p className="text-ui-fg-muted">No milestones set.</p>;
  return <ol className="divide-y divide-ui-border">
    {milestones.map(row => <li key={row.effectiveOn} className={`flex flex-wrap items-center justify-between gap-2 px-2 py-3 ${row.effectiveOn === current ? "border-l-2 border-ui-accent-fg bg-[color:var(--melo-nav-selected)]" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <time dateTime={row.effectiveOn}>{formatDate(row.effectiveOn)}</time>
        {row.effectiveOn === current && <StatusBadge label="In effect" tone="success" />}
        {row.effectiveOn === next && <StatusBadge label="Next" tone="neutral" />}
      </div>
      <strong>{row.minimumPercent}% minimum paid</strong>
    </li>)}
  </ol>;
}
