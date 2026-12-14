"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import type { UsageEntitlement } from "@school/convex/functions/foundation/usageContract";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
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
  return <WorkspacePanel compact title="Manage allowances" description="Publishing limits does not grant an allowance. A school needs a usage cycle tied to a contract.">
    <div className="flex flex-wrap gap-2 px-3 pb-3 sm:px-4">
      <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setDialog("limits")}>Configure limits and cycles</button>
      <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setDialog("review")}>Review AI usage</button>
    </div>
    {dialog === "limits" && <LimitActions schoolId={schoolId} data={data} contracts={contracts} onClose={() => setDialog(undefined)} />}
    {dialog === "review" && <AiReview schoolId={schoolId} onClose={() => setDialog(undefined)} />}
  </WorkspacePanel>;
}

function ActionForm({ title, children, confirmation = "CONFIRM", pending, error, disabled, onSubmit }: {
  title: string; children: ReactNode; confirmation?: string; pending: boolean; error?: string; disabled?: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <form className="grid gap-3 rounded-lg border border-ui-border p-3 sm:grid-cols-2" onSubmit={onSubmit}>
    <h3 className="font-extrabold sm:col-span-2">{title}</h3>{children}
    <label className={label}>Type {confirmation}<input className={workspaceInputClass} name="confirmation" pattern={confirmation} required /></label>
    {error && <p role="alert" className="break-words text-sm text-status-error-fg sm:col-span-2">{error}</p>}
    <button className={`${workspacePrimaryClass} sm:col-span-2 sm:justify-self-start`} type="submit" disabled={pending || disabled}>{pending ? "Saving…" : title}</button>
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
  const { action, busy } = useAllowanceAction();
  const versionOptions = data.versions.map(row => <option key={row._id} value={row._id}>{row.name} · v{row.version} · {utcDay(row.effectiveFrom)}</option>);
  const day = (form: FormData, name: string) => Date.parse(String(form.get(name)));
  const closing = data.closingCycle;

  return <WorkspaceDialog title="Limits and cycles" placement="right" wide closeDisabled={busy} onClose={onClose}>
    <div className="grid gap-4">
      {closing && <ActionForm title="Close reviewed cycle" confirmation="CLOSE" {...action("close", "Usage cycle closed", form => close({ schoolId, cycleId: closing._id, expectedMeters: closing.meters.map(({ meterType, allocatedUnits, consumedUnits }) => ({ meterType, allocatedUnits, consumedUnits })), reconciliationNote: String(form.get("reason")), confirmation: String(form.get("confirmation")) }))} disabled={busy || closing.meters.some(row => row.reservedUnits > 0)}>
        <p className="text-sm sm:col-span-2">{closing.code} ended {utcDay(closing.endAt)} (UTC). Review the balances. Any held usage or unreviewed AI overage blocks closing.</p>
        <ul className="text-sm sm:col-span-2">{closing.meters.map(row => <li key={row.meterType}>{labels[row.meterType]}: {row.allocatedUnits.toLocaleString()} allocated · {row.consumedUnits.toLocaleString()} used · {row.reservedUnits.toLocaleString()} held</li>)}</ul>
        <Input name="reason" title="Reconciliation note" />
      </ActionForm>}
      <ActionForm title="Publish a limits version" {...action("publish", "Limits version published", form => publish({ journalSchoolId: schoolId, code: String(form.get("code")), name: String(form.get("name")), expectedVersion: Math.max(0, ...data.versions.filter(row => row.code === form.get("code")).map(row => row.version)), effectiveFrom: day(form, "effective"), entitlement: entitlement(form), confirmation: String(form.get("confirmation")) }))}>
        <p className="text-sm text-ui-fg-muted sm:col-span-2">The Free / Starter preset is 100 MiB per school. Saving a version does not grant storage or activate a provider.</p>
        <Input name="code" title="Limits code" initial="free_starter_storage" /><Input name="name" title="Name" initial="Free / Starter storage" /><Input name="effective" title="Effective date (UTC)" type="date" />
        <Input name="warning" title="Notice threshold (%)" type="number" initial={75} /><Input name="critical" title="Urgent threshold (%)" type="number" initial={90} /><Input name="stop" title="Hard stop (%)" type="number" initial={100} />
        <Input name="fileCap" title="Maximum file size (bytes)" type="number" initial={fileCap} /><Input name="pageCap" title="Maximum pages per task" type="number" initial={80} />
        <label className={`${label} sm:col-span-2`}>Allowances (meter:base units:extra units)<textarea className={workspaceInputClass} name="allowances" rows={2} defaultValue={`storage_bytes:${starterStorage}:0`} required /></label>
        <label className={`${label} sm:col-span-2`}>Task limits (task:meter:units per item:max items:model)<textarea className={workspaceInputClass} name="profiles" rows={2} defaultValue={`knowledge_upload:storage_bytes:1:${fileCap}:secure-upload`} required /></label>
        <details className="break-words text-xs text-ui-fg-muted sm:col-span-2"><summary className="cursor-pointer py-2 font-bold text-ui-accent-fg">Meter and task names</summary><p>Meters: {Object.keys(labels).join(", ")}</p><p>Tasks: {tasks.join(", ")}</p><p>Teacher planning and assessment need separate AI token task limits. Each limit must cover the largest allowed prompt and match the approved OpenRouter model. OCR remains unavailable.</p></details>
      </ActionForm>
      <ActionForm title="Start a usage cycle" {...action("start", "Usage cycle started", form => {
        const contract = contracts.find(row => row._id === form.get("contract"));
        const version = data.versions.find(row => row._id === form.get("version"));
        if (!contract || !version) throw new Error("Choose a contract and limits version.");
        return start({ schoolId, contractId: contract._id, entitlementVersionId: version._id, startAt: day(form, "start"), endAt: day(form, "end"), confirmation: String(form.get("confirmation")) });
      })} disabled={busy || contracts.length === 0 || data.versions.length === 0}>
        <Select name="contract" title="School contract">{contracts.map(row => <option key={row._id} value={row._id}>{row.code} · v{row.version} · {utcDay(row.effectiveFrom)} to {utcDay(row.effectiveTo)}</option>)}</Select>
        <Select name="version" title="Limits version">{versionOptions}</Select><Input name="start" title="Start (UTC)" type="date" /><Input name="end" title="End (UTC, end date excluded)" type="date" />
      </ActionForm>
      <ActionForm title="Record an approved top-up" {...action("grant", "Usage top-up recorded", form => {
        const cycle = data.cycles.find(row => row._id === form.get("cycle"));
        if (!cycle) throw new Error("Choose the usage cycle.");
        return grant({ schoolId, cycleId: cycle._id, meterType: meter(String(form.get("meter"))), units: Number(form.get("units")), evidenceReference: String(form.get("reference")), reason: String(form.get("reason")), expiresAt: form.get("expiry") ? day(form, "expiry") : undefined, confirmation: String(form.get("confirmation")) });
      })} disabled={busy || data.cycles.length === 0}>
        <p className="text-sm text-ui-fg-muted sm:col-span-2">Adds approved units to a current cycle. No purchase takes place.</p>
        <Select name="cycle" title="Usage cycle">{data.cycles.map(row => <option key={row._id} value={row._id}>{row.code} · {utcDay(row.startAt)} to {utcDay(row.endAt)}</option>)}</Select>
        <Select name="meter" title="Allowance">{meterOptions}</Select><Input name="units" title="Units" type="number" /><Input name="expiry" title="Expiry (optional, UTC)" type="date" optional /><Input name="reference" title="Reviewed evidence reference" /><Input name="reason" title="Reason" />
      </ActionForm>
      <section className="space-y-3"><h3 className="font-extrabold">Allowance exceptions</h3>
        {!data.requests.length && <p className="text-sm text-ui-fg-muted">No pending requests among the latest 100.</p>}
        {data.requests.map(request => <ActionForm key={request._id} title={`Decide request for ${request.units.toLocaleString()} ${labels[request.meterType]}`} {...action(request._id, "Exception decision recorded", form => decide({ schoolId, requestId: request._id, outcome: form.get("outcome") === "approved" ? "approved" : "declined", reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) }))}>
          <Select name="outcome" title="Decision"><option value="approved">Approve</option><option value="declined">Decline</option></Select><Input name="reason" title="Reason" />
        </ActionForm>)}
      </section>
      <ActionForm title="Create a group pool" {...action("pool", "Group pool created", form => {
        const version = data.versions.find(row => row._id === form.get("version"));
        if (!version) throw new Error("Choose a limits version.");
        return createPool({ journalSchoolId: schoolId, groupId: String(form.get("group")) as Id<"schoolGroups">, entitlementVersionId: version._id, meterType: meter(String(form.get("meter"))), idempotencyKey: poolId, totalUnits: Number(form.get("units")), startAt: day(form, "start"), endAt: day(form, "end"), reason: String(form.get("reason")), confirmation: String(form.get("confirmation")) });
      }, () => setPoolId(crypto.randomUUID()))} disabled={busy || data.versions.length === 0}>
        <p className="text-sm text-ui-fg-muted sm:col-span-2">Creating a pool does not allocate units to any branch or charge the group.</p>
        <Input name="group" title="Reviewed group ID" /><Select name="version" title="Limits version">{versionOptions}</Select><Select name="meter" title="Allowance">{meterOptions}</Select><Input name="units" title="Total units" type="number" />
        <Input name="start" title="Start (UTC)" type="date" /><Input name="end" title="End (UTC, end date excluded)" type="date" /><Input name="reason" title="Reason" />
      </ActionForm>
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
