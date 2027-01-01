"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { UsageEntitlement } from "@school/convex/functions/foundation/usageContract";
import { appToast } from "@school/shared/toast";
import { WorkspaceActionRow, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { CommercialData } from "./CommercialRecordForms";
import { commercialError, utcDay } from "./display";

const usage = api.functions.academic.usageEntitlements;
const ai = api.functions.academic.aiSpend;
const labels = { ai_tokens: "AI tokens", ocr_pages: "OCR pages", storage_bytes: "Storage bytes" } as const;
const tasks = ["teacher_lesson_plan", "teacher_assessment", "provider_ocr", "knowledge_upload", "curriculum_generation", "ai_import"] as const;
const label = "grid gap-1 text-sm font-bold";
const starterStorage = 100 * 1024 * 1024;
const fileCap = 12 * 1024 * 1024;

function meter(value: string) {
  if (value === "ai_tokens" || value === "ocr_pages" || value === "storage_bytes") return value;
  throw new Error("Use an AI token, OCR page or storage meter.");
}
function entitlement(form: FormData): UsageEntitlement {
  const lines = (name: string) => String(form.get(name)).split("\n").map(line => line.trim()).filter(Boolean);
  return {
    allowances: lines("allowances").map(line => { const [type, base, grace] = line.split(":"); return { meterType: meter(type), baseUnits: Number(base), graceUnits: Number(grace) }; }),
    warningPercent: Number(form.get("warning")), criticalPercent: Number(form.get("critical")), hardStopPercent: Number(form.get("stop")), maxFileSizeBytes: Number(form.get("fileCap")), maxPagesPerOperation: Number(form.get("pageCap")),
    profiles: lines("profiles").map(line => {
      const [name, type, units, maxItems, modelProfile] = line.split(":");
      const task = tasks.find(candidate => candidate === name);
      if (!task) throw new Error("Check the task name in the allowed tasks list.");
      return { task, meterType: meter(type), unitsPerItem: Number(units), maxItems: Number(maxItems), modelProfile };
    }),
  };
}

function Input({ name, title, type = "text", initial, optional }: { name: string; title: string; type?: string; initial?: number | string; optional?: boolean }) {
  return <label className={label}>{title}<input className={workspaceInputClass} name={name} type={type} required={!optional} defaultValue={initial} /></label>;
}
function Select({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  return <label className={label}>{title}<select className={workspaceInputClass} name={name} required>{children}</select></label>;
}
const meterOptions = Object.entries(labels).map(([key, text]) => <option key={key} value={key}>{text}</option>);

export function EntitlementControls({ schoolId, data, contracts }: {
  schoolId: Id<"schools">;
  data: FunctionReturnType<typeof usage.getPlatformEntitlementWorkspace>;
  contracts: CommercialData["contracts"];
}) {
  const [dialog, setDialog] = useState<"limits" | "review">();
  const requestCount = data.requests.length;
  return <WorkspacePanel compact title="Manage allowances">
    <div className="space-y-2 px-3 pb-3 sm:px-4">
      {(data.closingCycle || requestCount > 0) && <ul className="text-sm text-ui-fg-muted">
        {data.closingCycle && <li>Ended cycle needs review before closing.</li>}
        {requestCount > 0 && <li>{requestCount.toLocaleString()} pending allowance {requestCount === 1 ? "request" : "requests"} in the latest records.</li>}
      </ul>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={workspacePrimaryClass} aria-haspopup="dialog" onClick={() => setDialog("limits")}>Limits and cycles</button>
        <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setDialog("review")}>Review AI usage</button>
      </div>
    </div>
    {dialog === "limits" && <LimitActions schoolId={schoolId} data={data} contracts={contracts} onClose={() => setDialog(undefined)} />}
    {dialog === "review" && <AiReview schoolId={schoolId} onClose={() => setDialog(undefined)} />}
  </WorkspacePanel>;
}

function ActionForm({ title, children, showHeading = true, confirmation = "CONFIRM", pending, error, disabled, onSubmit }: {
  title: string; children: ReactNode; showHeading?: boolean; confirmation?: string; pending: boolean; error?: string; disabled?: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [typed, setTyped] = useState("");
  const canSubmit = !pending && !disabled && typed === confirmation;
  return <form className="grid gap-3 rounded-lg border border-ui-border p-3 sm:grid-cols-2" onReset={() => setTyped("")} onSubmit={event => {
    event.preventDefault();
    if (canSubmit) onSubmit(event);
  }}>
    {showHeading && <h3 className="font-extrabold sm:col-span-2">{title}</h3>}{children}
    <label className={label}>Type {confirmation}<input className={workspaceInputClass} name="confirmation" value={typed} onChange={event => setTyped(event.target.value)} pattern={confirmation} disabled={pending} autoComplete="off" required /></label>
    {error && <p role="alert" className="break-words text-sm text-status-error-fg sm:col-span-2">{error}</p>}
    <button className={`${workspacePrimaryClass} sm:col-span-2 sm:justify-self-start`} type="submit" disabled={!canSubmit}>{pending ? "Saving…" : title}</button>
  </form>;
}

function useAllowanceAction() {
  const [pendingKey, setPending] = useState<string>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  function action(key: string, success: string, save: (form: FormData) => Promise<unknown>, afterSave?: () => void) {
    return {
      pending: pendingKey === key, disabled: pendingKey !== undefined, error: failure?.key === key ? failure.message : undefined,
      onSubmit: async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (pendingKey !== undefined) return;
        const element = event.currentTarget;
        const form = new FormData(element);
        setPending(key);
        setFailure(undefined);
        try {
          await save(form);
          element.reset();
          afterSave?.();
          appToast.success(success);
        } catch (error) {
          setFailure({ key, message: commercialError(error, "Could not confirm the save. Review the record and try again.") });
        } finally { setPending(undefined); }
      },
    };
  }
  return { action, busy: pendingKey !== undefined };
}

const limitTasks = {
  publish: "Publish a limits version",
  start: "Start a usage cycle",
  close: "Close reviewed cycle",
  grant: "Record an approved top-up",
  exceptions: "Decide allowance exceptions",
  pool: "Create a group pool",
} as const;
type LimitTask = keyof typeof limitTasks;

function LimitActions({ schoolId, contracts, data, onClose }: {
  schoolId: Id<"schools">; contracts: CommercialData["contracts"]; data: FunctionReturnType<typeof usage.getPlatformEntitlementWorkspace>; onClose: () => void;
}) {
  const publish = useMutation(usage.publishEntitlementVersion);
  const start = useMutation(usage.startUsageCycle);
  const close = useMutation(usage.closeUsageCycle);
  const grant = useMutation(usage.recordTopUpGrant);
  const decide = useMutation(usage.decideUsageException);
  const createPool = useMutation(usage.createGroupPool);
  const [poolId, setPoolId] = useState(() => crypto.randomUUID());
  const [task, setTask] = useState<LimitTask>();
  const taskHeading = useRef<HTMLHeadingElement>(null);
  const menuHeading = useRef<HTMLHeadingElement>(null);
  const taskTrigger = useRef<HTMLButtonElement | null>(null);
  const { action, busy } = useAllowanceAction();
  useEffect(() => {
    if (task) taskHeading.current?.focus();
    else if (taskTrigger.current) {
      (taskTrigger.current.isConnected ? taskTrigger.current : menuHeading.current)?.focus();
      taskTrigger.current = null;
    }
  }, [task]);
  const versionOptions = data.versions.map(row => <option key={row._id} value={row._id}>{row.name} · v{row.version} · {utcDay(row.effectiveFrom)}</option>);
  const day = (form: FormData, name: string) => Date.parse(String(form.get(name)));
  const closing = data.closingCycle;

  const requestCount = data.requests.length;
  const taskDetails: Record<LimitTask, string> = {
    close: closing ? `${closing.code} ended ${utcDay(closing.endAt)} (UTC). Review held usage and AI overages before closing.` : "No ended cycle to close.",
    publish: "Publish limits without granting any units.",
    start: "Choose a school contract and a published limits version.",
    grant: "Add approved units to a current cycle without making a purchase.",
    exceptions: requestCount ? `${requestCount.toLocaleString()} pending ${requestCount === 1 ? "request" : "requests"} in the latest records.` : "No pending requests in the latest records.",
    pool: "Set up a shared allowance without allocating units to branches or charging the group.",
  };

  return <WorkspaceDialog title="Limits and cycles" description="Choose one task. Publishing limits does not grant an allowance. A school needs a usage cycle tied to a contract." placement="right" wide scrollBody closeDisabled={busy} onClose={onClose}>
    <div hidden={task !== undefined}>
      <h3 ref={menuHeading} tabIndex={-1} className="mb-1 text-sm font-extrabold">Tasks</h3>
      <ul className="divide-y divide-ui-border border-y border-ui-border">
        {(Object.keys(limitTasks) as LimitTask[]).map(key => <li key={key}>
          <WorkspaceActionRow title={limitTasks[key]} description={taskDetails[key]} onSelect={event => {
            taskTrigger.current = event.currentTarget;
            setTask(key);
          }} />
        </li>)}
      </ul>
    </div>
    <div hidden={task === undefined} className="max-[720px]:[&_input]:text-base max-[720px]:[&_select]:text-base max-[720px]:[&_textarea]:text-base">
      <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => setTask(undefined)}>Back to tasks</button>
      <h3 ref={taskHeading} tabIndex={-1} className="mt-3 font-extrabold">{task && limitTasks[task]}</h3>
      {task && <p className="mb-3 text-sm text-ui-fg-muted [overflow-wrap:anywhere]">{taskDetails[task]}</p>}
      <div hidden={task !== "close"}>
        {closing && <ActionForm key={closing._id} showHeading={false} title={limitTasks.close} confirmation="CLOSE" {...action("close", "Usage cycle closed", form => close({ schoolId, cycleId: closing._id, expectedMeters: closing.meters.map(({ meterType, allocatedUnits, consumedUnits }) => ({ meterType, allocatedUnits, consumedUnits })), reconciliationNote: String(form.get("reason")), confirmation: String(form.get("confirmation")) }))} disabled={busy || closing.meters.some(row => row.reservedUnits > 0)}>
          <ul className="space-y-1 text-sm tabular-nums sm:col-span-2">{closing.meters.map(row => <li key={row.meterType}><strong>{labels[row.meterType]}:</strong> {row.allocatedUnits.toLocaleString()} allocated · {row.consumedUnits.toLocaleString()} used · {row.reservedUnits.toLocaleString()} held</li>)}</ul>
          <p className="text-sm text-ui-fg-muted sm:col-span-2">Any held usage or unreviewed AI overage blocks closing.</p>
          {closing.meters.some(row => row.reservedUnits > 0) && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-2 text-sm text-status-warning-fg sm:col-span-2">Resolve the held usage shown above before closing.</p>}
          <Input name="reason" title="Reconciliation note" />
        </ActionForm>}
      </div>
      <div hidden={task !== "publish"}>
        <ActionForm showHeading={false} title={limitTasks.publish} {...action("publish", "Limits version published", form => publish({ journalSchoolId: schoolId, code: String(form.get("code")), name: String(form.get("name")), expectedVersion: Math.max(0, ...data.versions.filter(row => row.code === form.get("code")).map(row => row.version)), effectiveFrom: day(form, "effective"), entitlement: entitlement(form), confirmation: String(form.get("confirmation")) }))}>
          <p className="text-sm text-ui-fg-muted sm:col-span-2">The Free / Starter preset is 100 MiB per school. Saving a version does not grant storage or activate a provider.</p>
          <Input name="code" title="Limits code" initial="free_starter_storage" /><Input name="name" title="Name" initial="Free / Starter storage" /><Input name="effective" title="Effective date (UTC)" type="date" />
          <Input name="warning" title="Notice threshold (%)" type="number" initial={75} /><Input name="critical" title="Urgent threshold (%)" type="number" initial={90} /><Input name="stop" title="Hard stop (%)" type="number" initial={100} />
          <Input name="fileCap" title="Maximum file size (bytes)" type="number" initial={fileCap} /><Input name="pageCap" title="Maximum pages per task" type="number" initial={80} />
          <label className={`${label} sm:col-span-2`}>Allowances (meter:base units:extra units)<textarea className={workspaceInputClass} name="allowances" rows={2} defaultValue={`storage_bytes:${starterStorage}:0`} required /></label>
          <label className={`${label} sm:col-span-2`}>Task limits (task:meter:units per item:max items:model)<textarea className={workspaceInputClass} name="profiles" rows={2} defaultValue={`knowledge_upload:storage_bytes:1:${fileCap}:secure-upload`} required /></label>
          <details className="break-words text-xs text-ui-fg-muted sm:col-span-2"><summary className="cursor-pointer py-2 font-bold text-ui-accent-fg">Meter and task names</summary><p>Meters: {Object.keys(labels).join(", ")}</p><p>Tasks: {tasks.join(", ")}</p><p>Teacher planning and assessment need separate AI token task limits. Each limit must cover the largest allowed prompt and match the approved OpenRouter model. OCR remains unavailable.</p></details>
        </ActionForm>
      </div>
      <div hidden={task !== "start"}>
        <ActionForm showHeading={false} title={limitTasks.start} {...action("start", "Usage cycle started", form => {
          const contract = contracts.find(row => row._id === form.get("contract"));
          const version = data.versions.find(row => row._id === form.get("version"));
          if (!contract || !version) throw new Error("Choose a contract and limits version.");
          return start({ schoolId, contractId: contract._id, entitlementVersionId: version._id, startAt: day(form, "start"), endAt: day(form, "end"), confirmation: String(form.get("confirmation")) });
        })} disabled={busy || contracts.length === 0 || data.versions.length === 0}>
          {(contracts.length === 0 || data.versions.length === 0) && <p className="text-sm text-ui-fg-muted sm:col-span-2">{contracts.length === 0 ? "No school contract on record. " : ""}{data.versions.length === 0 ? "No published limits version on record." : ""}</p>}
          <Select name="contract" title="School contract">{contracts.map(row => <option key={row._id} value={row._id}>{row.code} · v{row.version} · {utcDay(row.effectiveFrom)} to {utcDay(row.effectiveTo)}</option>)}</Select>
          <Select name="version" title="Limits version">{versionOptions}</Select><Input name="start" title="Start (UTC)" type="date" /><Input name="end" title="End (UTC, end date excluded)" type="date" />
        </ActionForm>
      </div>
      <div hidden={task !== "grant"}>
        <ActionForm showHeading={false} title={limitTasks.grant} {...action("grant", "Usage top-up recorded", form => {
          const cycle = data.cycles.find(row => row._id === form.get("cycle"));
          if (!cycle) throw new Error("Choose the usage cycle.");
          return grant({ schoolId, cycleId: cycle._id, meterType: meter(String(form.get("meter"))), units: Number(form.get("units")), evidenceReference: String(form.get("reference")), reason: String(form.get("reason")), expiresAt: form.get("expiry") ? day(form, "expiry") : undefined, confirmation: String(form.get("confirmation")) });
        })} disabled={busy || data.cycles.length === 0}>
          {data.cycles.length === 0 && <p className="text-sm text-ui-fg-muted sm:col-span-2">No usage cycle on record.</p>}
          <Select name="cycle" title="Usage cycle">{data.cycles.map(row => <option key={row._id} value={row._id}>{row.code} · {utcDay(row.startAt)} to {utcDay(row.endAt)}</option>)}</Select>
          <Select name="meter" title="Allowance">{meterOptions}</Select><Input name="units" title="Units in selected allowance" type="number" /><Input name="expiry" title="Expiry (optional, UTC)" type="date" optional /><Input name="reference" title="Reviewed evidence reference" /><Input name="reason" title="Reason" />
        </ActionForm>
      </div>
      <div hidden={task !== "exceptions"}>
        <div className="space-y-3">
          {data.requests.map(request => {
            const cycle = data.cycles.find(row => row._id === request.cycleId);
            return <ActionForm key={request._id} title={`Decide request for ${request.units.toLocaleString()} ${request.meterType === "storage_bytes" ? "bytes" : labels[request.meterType]}`} {...action(request._id, "Exception decision recorded", form => {
              const outcome = form.get("outcome");
              if (outcome !== "approved" && outcome !== "declined") throw new Error("Choose whether to approve or decline this request.");
              return decide({ schoolId, requestId: request._id, outcome, reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
            })}>
              <div className="space-y-1 text-sm text-ui-fg-muted [overflow-wrap:anywhere] sm:col-span-2">
                <p>{cycle ? `${cycle.code} · ${utcDay(cycle.startAt)} to ${utcDay(cycle.endAt)} (UTC)` : `Cycle ${request.cycleId}`} · Requested {utcDay(request.requestedAt)} (UTC)</p>
                <p>Request reason: {request.reason}</p>
              </div>
              <Select name="outcome" title="Decision"><option value="">Choose a decision</option><option value="approved">Approve</option><option value="declined">Decline</option></Select><Input name="reason" title="Decision reason" />
            </ActionForm>;
          })}
        </div>
      </div>
      <div hidden={task !== "pool"}>
        <ActionForm showHeading={false} title={limitTasks.pool} {...action("pool", "Group pool created", form => {
          const version = data.versions.find(row => row._id === form.get("version"));
          if (!version) throw new Error("Choose a limits version.");
          return createPool({ journalSchoolId: schoolId, groupId: String(form.get("group")) as Id<"schoolGroups">, entitlementVersionId: version._id, meterType: meter(String(form.get("meter"))), idempotencyKey: poolId, totalUnits: Number(form.get("units")), startAt: day(form, "start"), endAt: day(form, "end"), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
        }, () => setPoolId(crypto.randomUUID()))} disabled={busy || data.versions.length === 0}>
          {data.versions.length === 0 && <p className="text-sm text-ui-fg-muted sm:col-span-2">No published limits version on record.</p>}
          <Input name="group" title="Reviewed group ID" /><Select name="version" title="Limits version">{versionOptions}</Select><Select name="meter" title="Allowance">{meterOptions}</Select><Input name="units" title="Total units in selected allowance" type="number" />
          <Input name="start" title="Start (UTC)" type="date" /><Input name="end" title="End (UTC, end date excluded)" type="date" /><Input name="reason" title="Reason" />
        </ActionForm>
      </div>
    </div>
  </WorkspaceDialog>;
}

function AiReview({ schoolId, onClose }: { schoolId: Id<"schools">; onClose: () => void }) {
  const recent = useQuery(ai.recent, { schoolId });
  const unresolved = usePaginatedQuery(ai.unresolved, { schoolId }, { initialNumItems: 50 });
  const reconcile = useMutation(ai.reconcile);
  const review = useMutation(ai.reviewOverage);
  const { action, busy } = useAllowanceAction();
  return <WorkspaceDialog title="Review AI usage" placement="right" wide onClose={onClose} closeDisabled={busy}>
    <div className="space-y-3">
      <p className="text-sm text-ui-fg-muted">Check the provider records before entering token counts. Unresolved usage stays held and blocks cycle close. Token counts are not provider prices.</p>
      <h3 className="font-extrabold">Unresolved attempts</h3>
      {unresolved.status === "LoadingFirstPage" ? <p role="status">Loading unresolved attempts…</p> : unresolved.results.length === 0 && <p className="text-sm">No unresolved attempts for this school.</p>}
      {unresolved.results.map(row => <ActionForm key={row.id} title="Reconcile from provider evidence" confirmation="RECONCILE" {...action(row.id, "AI usage reconciled", form => reconcile({ attemptId: row.id, inputTokens: Number(form.get("input")), outputTokens: Number(form.get("output")), outcome: form.get("outcome") === "succeeded" ? "succeeded" : "failed", evidence: String(form.get("evidence")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) }))}>
        <p className="text-xs [overflow-wrap:anywhere] sm:col-span-2">{row.modelId} · {row.estimatedUnits.toLocaleString()} held · {row.id} · {new Date(row.updatedAt).toISOString()}</p>
        <Input name="input" title="Measured input tokens" type="number" /><Input name="output" title="Measured output tokens" type="number" /><Select name="outcome" title="Outcome"><option value="failed">Failed</option><option value="succeeded">Succeeded</option></Select>
        <Input name="evidence" title="Provider evidence ID" /><Input name="reason" title="Review reason" />
      </ActionForm>)}
      {unresolved.status === "CanLoadMore" && <button className={workspaceControlClass} type="button" onClick={() => unresolved.loadMore(50)}>Load more unresolved attempts</button>}
      <ActionForm title="Review a settled overage" confirmation="REVIEW" {...action("overage", "Overage review recorded", form => review({ attemptId: String(form.get("attempt")) as Id<"usageOperationAttempts">, evidence: String(form.get("evidence")), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) }))}>
        <Input name="attempt" title="Attempt ID" /><Input name="evidence" title="Provider evidence ID" /><Input name="reason" title="Reason" />
      </ActionForm>
      <details className="rounded-lg border border-ui-border p-3 text-sm [overflow-wrap:anywhere]">
        <summary className="cursor-pointer py-2 font-bold text-ui-accent-fg">Recent school AI attempts</summary>
        <p className="text-xs text-ui-fg-muted">AI attempts among the latest 100 usage attempts. No price reported means cost is unknown.</p>
        {!recent ? <p role="status">Loading attempts…</p> : recent.length === 0 ? <p>No AI attempts in the recent records.</p> : <ul className="divide-y divide-ui-border">{recent.map(row => <li key={row.id} className="py-2 text-xs">
          <p className="font-bold">{row.modelId} · {row.status.replaceAll("_", " ")}</p><p>Estimated {row.estimate.toLocaleString()} · measured {row.inputTokens === null || row.outputTokens === null ? "unknown" : `${row.inputTokens} input + ${row.outputTokens} output`}</p>
          {row.overage && <p>{row.overageReviewedAt ? "Overage reviewed" : "Overage needs review"}</p>}
          {row.status === "settled" && !row.resultId && <p>No draft saved.</p>}
          <p>{row.id} · Evidence {row.evidence ?? "pending"}</p>
        </li>)}</ul>}
      </details>
    </div>
  </WorkspaceDialog>;
}
