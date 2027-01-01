"use client";
import { useDirtyForm } from "@school/shared/drafts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspaceDialog, WorkspacePanel, WorkspaceProgressTrack, workspaceContentClass, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
type LocalMutation = (args: Record<string, unknown>) => Promise<unknown>;

const MAX_TIMEOUT_MS = 2_147_483_647;
const FALLBACK_REFRESH_MS = 5 * 60_000;

const meterLabels = {
  ai_tokens: { name: "AI tokens", unit: "token" },
  ocr_pages: { name: "OCR pages", unit: "page" },
  storage_bytes: { name: "Storage bytes", unit: "byte" },
} as const;
type MeterType = keyof typeof meterLabels;

const utcDateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function formatUnits(meterType: MeterType, count: number) {
  return `${count.toLocaleString()} ${meterLabels[meterType].unit}${count === 1 ? "" : "s"}`;
}

const eventLabels: Partial<Record<string, string>> = {
  teacher_lesson_plan: "Lesson plan generation",
  teacher_assessment: "Assessment generation",
  knowledge_material_secure_http_upload: "Knowledge library upload",
};

export default function UsagePage() {
  const { workspaceAccess } = useAuth();
  const [readinessNow, setReadinessNow] = useState(() => Date.now());
  const schoolId = workspaceAccess?.state === "ready"
    ? workspaceAccess.branch.schoolId as Id<"schools"> : undefined;
  const allowed = workspaceAccess?.state === "ready"
    ? hasEffectiveCapability(workspaceAccess, "finance.reports.view") : undefined;
  const args = schoolId && allowed ? { schoolId } : "skip";
  const meters = useQuery(api.functions.academic.metering.getUsageStatus, args);
  const entitlement = useQuery(api.functions.academic.usageEntitlements.getUsageWorkspace, schoolId && allowed ? { schoolId, now: readinessNow } : "skip");
  const cycleStartAt = entitlement?.cycle?.startAt;
  const cycleEndAt = entitlement?.cycle?.endAt;
  useEffect(() => {
    if (!schoolId || !allowed || entitlement === undefined) return;
    const now = Date.now();
    const candidates = [cycleStartAt, cycleEndAt].filter(
      (boundary): boundary is number => typeof boundary === "number" && boundary > now,
    );
    const delay = candidates.length > 0
      ? Math.min(Math.max(1_000, Math.min(...candidates) - now + 1_000), MAX_TIMEOUT_MS)
      : FALLBACK_REFRESH_MS;
    const timer = window.setTimeout(() => setReadinessNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [allowed, cycleEndAt, cycleStartAt, entitlement, readinessNow, schoolId]);
  const requestException = useMutation("functions/academic/usageEntitlements:requestUsageException" as never) as unknown as LocalMutation;
  const allocatePool = useMutation("functions/academic/usageEntitlements:allocateGroupPoolToBranch" as never) as unknown as LocalMutation;
  const [allocationId, setAllocationId] = useState(() => crypto.randomUUID());
  const [exceptionRequestKey, setExceptionRequestKey] = useState(() => crypto.randomUUID());
  const [message, setMessage] = useState("");
  const [poolDirty, setPoolDirty] = useState(false);
  useDirtyForm({ name: "Group allowance", isDirty: poolDirty, discard: () => setPoolDirty(false) });
  const [poolMessage, setPoolMessage] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [exceptionError, setExceptionError] = useState("");
  const events = useQuery(api.functions.academic.metering.listUsageEvents, args);
  if (allowed === false) return <p role="alert">Usage access denied.</p>;
  if (!meters || !events || !entitlement || !schoolId) return <p role="status">Loading usage…</p>;
  const { cycle } = entitlement;
  return <main className={workspaceContentClass}>
    <PageHeader tone="first-bell" eyebrow="Finance / Usage" title="Usage and allowances"
      description="Recorded branch usage only, so some AI activity may be missing. Subscription invoices and collection fees are separate."
      actions={<Link href="/billing/subscription" className={workspaceControlClass}>Melo subscription</Link>} />
    {!cycle && <p role="status">No current allowance cycle. A subscription or unpaid invoice does not activate an allowance.</p>}
    {cycle && <p role="status" className="text-sm">{entitlement.aiGenerationAvailable
      ? "Teachers can request an AI usage estimate, subject to a model check."
      : "AI usage estimates are unavailable. A current contract, approved model and enough tokens are required."} This allowance does not enable provider OCR.</p>}
    {cycle && <WorkspacePanel compact title="Current allowance cycle" description={`${cycle.code} v${cycle.version} · UTC`}>
      <div className="space-y-2 border-t border-ui-border p-3.5 text-sm">
        <p className="font-bold">{utcDateTime.format(cycle.startAt)} to {utcDateTime.format(cycle.endAt)} (end exclusive)</p>
        <p className="text-ui-fg-muted">Notice at {cycle.warningPercent}%, urgent warning at {cycle.criticalPercent}%, stop at {cycle.hardStopPercent}%. Limit of {formatUnits("storage_bytes", cycle.maxFileSizeBytes)} per file and {formatUnits("ocr_pages", cycle.maxPagesPerOperation)} per operation.</p>
        <ul className="divide-y divide-ui-border border-y border-ui-border">{entitlement.meters.map(m => <li key={m.meterType} className="py-2">
          <strong>{meterLabels[m.meterType].name}: {formatUnits(m.meterType, m.availableUnits)} available.</strong> <span className="text-ui-fg-muted">Base {m.baseUnits.toLocaleString()}, grace {m.graceUnits.toLocaleString()}, top-ups {m.topUpUnits.toLocaleString()}, approved exceptions {m.exceptionUnits.toLocaleString()}, group pool {m.poolUnits.toLocaleString()}.</span>
        </li>)}</ul>
      </div>
    </WorkspacePanel>}
    {!meters.length && <p role="status">No usage meters recorded.</p>}
    {meters.length > 0 && <WorkspacePanel compact title="Metered usage">
      <ul className="divide-y divide-ui-border border-t border-ui-border">{meters.map(m => <li className="space-y-2 p-3.5 text-sm" key={m.meterType}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-extrabold">{meterLabels[m.meterType].name}</h3>
          <strong className="tabular-nums">{(m.consumedUnits + m.reservedUnits).toLocaleString()} / {formatUnits(m.meterType, m.allocatedUnits)}</strong>
        </div>
        <p className="text-ui-fg-muted">{formatUnits(m.meterType, m.consumedUnits)} used · {formatUnits(m.meterType, m.reservedUnits)} held · {formatUnits(m.meterType, m.availableUnits)} available out of {formatUnits(m.meterType, m.allocatedUnits)} allocated</p>
        <WorkspaceProgressTrack label={`${meterLabels[m.meterType].name} used and held`} percent={m.utilizationPercent} />
        <p role={m.isCritical90 || m.isHardStopped ? "alert" : "status"}>
          {m.isHardStopped ? "Recorded allowance exhausted: new reservations are blocked." : m.isCritical90 ? "Urgent: plan remaining work with your administrator." : m.isWarning75 ? "Review your remaining allowance." : "Within recorded allowance."}
        </p>
        <p className="text-ui-fg-muted">Recorded reset schedule: {m.resetCadence}. Last reset: {utcDateTime.format(m.lastResetAt)} UTC. This meter does not show the next reset or expiry date.</p>
        {m.meterType === "storage_bytes" && <p className="text-ui-fg-muted">Storage bytes: active: {m.activeStorageBytes?.toLocaleString() ?? "not recorded"}; trash: {m.trashStorageBytes?.toLocaleString() ?? "not recorded"}; temporary: {m.tempStorageBytes?.toLocaleString() ?? "not recorded"}. Trash still counts toward storage. Knowledge library usage may be incomplete.</p>}
      </li>)}</ul>
    </WorkspacePanel>}
    {cycle && <WorkspacePanel compact title="Exceptions" description="A request does not increase the allowance. Recent requests are counted below."
      action={<button type="button" aria-haspopup="dialog" className={workspacePrimaryClass} onClick={() => { setMessage(""); setExceptionError(""); setRequesting(true); }}>Request an exception</button>}>
      <div className="space-y-2 border-t border-ui-border p-3.5 text-sm">
        {message && <p role="status">{message}</p>}
        <p className="text-ui-fg-muted">{entitlement.requests.length} recent exception requests.</p>
      </div>
    </WorkspacePanel>}
    {cycle && requesting && <WorkspaceDialog title="Request a usage exception" placement="right" onClose={() => setRequesting(false)}>
      <form className="space-y-3" onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setExceptionError("");
        try {
          await requestException({ schoolId, cycleId: cycle._id, requestKey: exceptionRequestKey, meterType: String(form.get("meterType")), units: Number(form.get("units")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
          setExceptionRequestKey(crypto.randomUUID());
          setRequesting(false);
          setMessage("Exception requested. No allowance was granted.");
        } catch (error) { setMessage(""); setExceptionError(error instanceof Error ? error.message : "Request failed; values retained."); }
      }}>
        <label className="grid gap-1 text-sm font-bold">Meter<select className={workspaceInputClass} name="meterType">{entitlement.meters.map(m => <option key={m.meterType} value={m.meterType}>{meterLabels[m.meterType].name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-bold">Requested units<input className={workspaceInputClass} name="units" type="number" min={1} required /></label>
        <label className="grid gap-1 text-sm font-bold">Reason<input className={workspaceInputClass} name="reason" minLength={8} maxLength={240} required /></label>
        <label className="grid gap-1 text-sm font-bold">Type REQUEST<input className={workspaceInputClass} name="confirmation" pattern="REQUEST" required /></label>
        {exceptionError && <p role="alert" className="text-sm text-status-error-fg">{exceptionError}</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <button type="button" className={workspaceControlClass} onClick={() => setRequesting(false)}>Cancel</button>
          <button type="submit" className={workspacePrimaryClass}>Request exception</button>
        </div>
      </form>
    </WorkspaceDialog>}
    {cycle && entitlement.canAllocatePool && <WorkspacePanel compact title="Allocate group allowance to this branch">
      <form onChange={() => setPoolDirty(true)} className="grid gap-2 border-t border-ui-border p-3.5 text-sm sm:grid-cols-2" onSubmit={async event => {
        event.preventDefault();
        const formElement = event.currentTarget;
        const form = new FormData(formElement);
        try {
          await allocatePool({ poolId: String(form.get("poolId")) as Id<"usageGroupPools">, schoolId, cycleId: cycle._id, idempotencyKey: allocationId, units: Number(form.get("units")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
          formElement.reset();
          setPoolDirty(false);
          setAllocationId(crypto.randomUUID());
          setPoolMessage("Pool units allocated to this branch.");
        } catch (error) { setPoolMessage(error instanceof Error ? error.message : "Allocation failed; values retained."); }
      }}>
        <label className="grid gap-1 font-bold">Group pool<select className={workspaceInputClass} name="poolId">{entitlement.groupPools.map(pool => <option key={pool._id} value={pool._id}>{meterLabels[pool.meterType].name} · {formatUnits(pool.meterType, pool.totalUnits)} total</option>)}</select></label>
        <label className="grid gap-1 font-bold">Units to allocate<input className={workspaceInputClass} name="units" type="number" min={1} required /></label>
        <label className="grid gap-1 font-bold">Reason<input className={workspaceInputClass} name="reason" minLength={8} required /></label>
        <label className="grid gap-1 font-bold">Type ALLOCATE<input className={workspaceInputClass} name="confirmation" pattern="ALLOCATE" required /></label>
        <button className={workspaceControlClass} disabled={!entitlement.groupPools.length}>Allocate units</button>
        {poolMessage && <p role="status" className="sm:col-span-2">{poolMessage}</p>}
      </form>
    </WorkspacePanel>}
    <WorkspacePanel compact title="Limits and remedies">
      <div className="space-y-2 border-t border-ui-border p-3.5 text-sm">
        <p>Held AI quotes count toward availability. Provider-reported tokens are charged even if generation fails validation. Unused hold returns after measured settlement; uncertain provider outcomes keep the hold for Platform review.</p>
        <p>Configured grace, top-up grants, group-pool allocations and approved exceptions are displayed separately above. Expired grants are excluded. Contact Platform for a reviewed recorded top-up grant; it is not a purchase receipt.</p>
        <button type="button" className={workspaceControlClass} disabled>Buy top-up — payment unavailable</button>
        <p>Customer monetary usage charges: unavailable (no approved usage price or currency). Provider economics are restricted to Platform and are not a customer bill. No zero-cost claim.</p>
        <p>Teacher lesson and assessment generation requires a reviewed AI token profile and an active contract-bound cycle. Teachers review a quote and confirm before one provider call. Provider OCR and other paid generation routes remain disabled.</p>
      </div>
    </WorkspacePanel>
    <WorkspacePanel compact title="Recent recorded usage" description="Up to 50 events · UTC">
      <div className="border-t border-ui-border p-3.5 text-sm">
        {!events.length && <p className="text-ui-fg-muted">No usage events recorded; this does not prove no provider spend.</p>}
        <ul className="space-y-2">{events.map(e => <li key={e._id}>{utcDateTime.format(e.timestamp)} · {Object.hasOwn(eventLabels, e.operationName) ? eventLabels[e.operationName] : e.operationName} · {formatUnits(e.meterType, e.unitsDelta)}</li>)}</ul>
      </div>
    </WorkspacePanel>
  </main>;
}
