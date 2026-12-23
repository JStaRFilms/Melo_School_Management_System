"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../../packages/convex/_generated/api";
import type { Id } from "../../../../../packages/convex/_generated/dataModel";
import { useAuth } from "@/AuthProvider";
import { hasEffectiveCapability } from "@school/shared";
import { workspaceControlClass, workspaceInputClass, WorkspaceProgressTrack } from "@school/ui";
type LocalMutation = (args: Record<string, unknown>) => Promise<unknown>;

const MAX_TIMEOUT_MS = 2_147_483_647;
const FALLBACK_REFRESH_MS = 5 * 60_000;

const meterLabels = {
  ai_tokens: { name: "AI tokens", unit: "token" },
  ocr_pages: { name: "OCR pages", unit: "page" },
  storage_bytes: { name: "Storage bytes", unit: "byte" },
} as const;
type MeterType = keyof typeof meterLabels;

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
  const events = useQuery(api.functions.academic.metering.listUsageEvents, args);
  if (allowed === false) return <p role="alert">Usage access denied.</p>;
  if (!meters || !events || !entitlement || !schoolId) return <p role="status">Loading usage…</p>;
  const { cycle } = entitlement;
  return <main className="mx-auto max-w-4xl space-y-5 p-4">
    <h1 className="text-xl font-semibold">Usage and allowances</h1>
    <p>Only recorded usage for this branch is shown, so some AI activity may be missing. Subscription invoices and collection fees are separate.</p>
    <Link href="/billing/subscription">Melo subscription</Link>
    {!cycle && <p role="status">No current allowance cycle. A subscription or unpaid invoice does not activate an allowance.</p>}
    {cycle && <p role="status">{entitlement.aiGenerationAvailable
      ? "Teachers can request an AI usage estimate, subject to a model check."
      : "AI usage estimates are unavailable. A current contract, approved model and enough tokens are required."} This allowance does not enable provider OCR.</p>}
    {cycle && <section className="space-y-2 border-b border-ui-border pb-4">
      <h2 className="font-semibold">Current allowance cycle</h2>
      <p>{cycle.code} v{cycle.version} · {new Date(cycle.startAt).toISOString()} to {new Date(cycle.endAt).toISOString()} (end exclusive)</p>
      <p>Notice at {cycle.warningPercent}%, urgent warning at {cycle.criticalPercent}%, stop at {cycle.hardStopPercent}%. Limit of {formatUnits("storage_bytes", cycle.maxFileSizeBytes)} per file and {formatUnits("ocr_pages", cycle.maxPagesPerOperation)} per operation.</p>
      {entitlement.meters.map(m => <p key={m.meterType}>
        {meterLabels[m.meterType].name}: {formatUnits(m.meterType, m.availableUnits)} available. Base {m.baseUnits.toLocaleString()}, grace {m.graceUnits.toLocaleString()}, top-ups {m.topUpUnits.toLocaleString()}, approved exceptions {m.exceptionUnits.toLocaleString()}, group pool {m.poolUnits.toLocaleString()}.
      </p>)}
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={async event => {
        event.preventDefault();
        const formElement = event.currentTarget;
        const form = new FormData(formElement);
        try {
          await requestException({ schoolId, cycleId: cycle._id, requestKey: exceptionRequestKey, meterType: String(form.get("meterType")), units: Number(form.get("units")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
          formElement.reset();
          setExceptionRequestKey(crypto.randomUUID());
          setMessage("Exception requested. No allowance was granted.");
        } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed; values retained."); }
      }}>
        <label>Usage type<select className={workspaceInputClass} name="meterType">{entitlement.meters.map(m => <option key={m.meterType} value={m.meterType}>{meterLabels[m.meterType].name}</option>)}</select></label>
        <label>Requested amount<input className={workspaceInputClass} name="units" type="number" min={1} required /></label>
        <label>Reason<input className={workspaceInputClass} name="reason" minLength={8} maxLength={240} required /></label>
        <label>Type REQUEST<input className={workspaceInputClass} name="confirmation" pattern="REQUEST" required /></label>
        <button className={workspaceControlClass}>Request exception</button>
      </form>
      <p role="status">{message}</p>
      <p>{entitlement.requests.length} recent exception requests. Submitting a request does not increase your allowance.</p>
      {entitlement.canAllocatePool && <form className="grid gap-2 sm:grid-cols-2" onSubmit={async event => {
        event.preventDefault();
        const formElement = event.currentTarget;
        const form = new FormData(formElement);
        try {
          await allocatePool({ poolId: String(form.get("poolId")) as Id<"usageGroupPools">, schoolId, cycleId: cycle._id, idempotencyKey: allocationId, units: Number(form.get("units")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
          formElement.reset();
          setAllocationId(crypto.randomUUID());
          setMessage("Pool units allocated to this branch.");
        } catch (error) { setMessage(error instanceof Error ? error.message : "Allocation failed; values retained."); }
      }}>
        <h3 className="font-semibold sm:col-span-2">Allocate group allowance to this branch</h3>
        <label>Group pool<select className={workspaceInputClass} name="poolId">{entitlement.groupPools.map(pool => <option key={pool._id} value={pool._id}>{meterLabels[pool.meterType].name} · {formatUnits(pool.meterType, pool.totalUnits)} total</option>)}</select></label>
        <label>Amount to allocate<input className={workspaceInputClass} name="units" type="number" min={1} required /></label>
        <label>Reason<input className={workspaceInputClass} name="reason" minLength={8} required /></label>
        <label>Type ALLOCATE<input className={workspaceInputClass} name="confirmation" pattern="ALLOCATE" required /></label>
        <button className={workspaceControlClass} disabled={!entitlement.groupPools.length}>Allocate units</button>
      </form>}
    </section>}
    {!meters.length && <p role="status">No usage meters recorded.</p>}
    {meters.map(m => <section className="space-y-2 border-b border-ui-border pb-4" key={m.meterType}>
      <h2 className="font-semibold">{meterLabels[m.meterType].name}</h2>
      <p>{formatUnits(m.meterType, m.consumedUnits)} used · {formatUnits(m.meterType, m.reservedUnits)} held · {formatUnits(m.meterType, m.availableUnits)} available out of {formatUnits(m.meterType, m.allocatedUnits)} allocated</p>
      <WorkspaceProgressTrack label={`${meterLabels[m.meterType].name} used and held`} percent={m.utilizationPercent} />
      <p role={m.isCritical90 || m.isHardStopped ? "alert" : "status"}>
        {m.isHardStopped ? "Recorded allowance exhausted: new reservations are blocked." : m.isCritical90 ? "Urgent: plan remaining work with your administrator." : m.isWarning75 ? "Review your remaining allowance." : "Within recorded allowance."}
      </p>
      <p>Recorded reset schedule: {m.resetCadence}. Last reset: {new Date(m.lastResetAt).toISOString()}. This meter does not show the next reset or expiry date.</p>
      {m.meterType === "storage_bytes" && <p>Storage bytes: active: {m.activeStorageBytes?.toLocaleString() ?? "not recorded"}; trash: {m.trashStorageBytes?.toLocaleString() ?? "not recorded"}; temporary: {m.tempStorageBytes?.toLocaleString() ?? "not recorded"}. Trash still counts toward storage. Knowledge library usage may be incomplete.</p>}
    </section>)}
    <section className="space-y-2">
      <h2 className="font-semibold">Limits and remedies</h2>
      <p>Held AI quotes count toward availability. Provider-reported tokens are charged even if generation fails validation. Unused hold returns after measured settlement; uncertain provider outcomes keep the hold for Platform review.</p>
      <p>Configured grace, top-up grants, group-pool allocations and approved exceptions are displayed separately above. Expired grants are excluded. Contact Platform for a reviewed recorded top-up grant; it is not a purchase receipt.</p>
      <button disabled>Buy top-up — payment unavailable</button>
      <p>Customer monetary usage charges: unavailable (no approved usage price or currency). Provider economics are restricted to Platform and are not a customer bill. No zero-cost claim.</p>
      <p>Teacher lesson and assessment generation requires a reviewed AI token profile and an active contract-bound cycle. Teachers review a quote and confirm before one provider call. Provider OCR and other paid generation routes remain disabled.</p>
    </section>
    <section>
      <h2 className="font-semibold">Recent recorded usage (up to 50 events)</h2>
      {!events.length && <p>No usage events recorded; this does not prove no provider spend.</p>}
      <ul className="space-y-2">{events.map(e => <li key={e._id}>{new Date(e.timestamp).toISOString()} · {Object.hasOwn(eventLabels, e.operationName) ? eventLabels[e.operationName] : e.operationName} · {formatUnits(e.meterType, e.unitsDelta)}</li>)}</ul>
    </section>
  </main>;
}
