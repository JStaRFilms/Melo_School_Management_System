"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspacePanel } from "@school/ui";
import { utcDay } from "./display";
import { UsageCosts } from "./UsageCosts";
import { EntitlementControls } from "./EntitlementControls";

const usage = api.functions.academic.usageEntitlements;
const meters = { storage_bytes: "File storage", ai_tokens: "AI tokens", ocr_pages: "OCR pages" } as const;
const MAX_TIMEOUT_MS = 2_147_483_647;
const COARSE_FALLBACK_MS = 15 * 60_000;

function mib(bytes: number) { return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`; }

function getNextUsageBoundary(
  now: number,
  cycle: { startAt?: number; endAt?: number } | null | undefined,
  contracts?: Array<{ effectiveFrom?: number; effectiveTo?: number }>,
): number | null {
  const candidates: number[] = [];
  if (typeof cycle?.startAt === "number" && Number.isFinite(cycle.startAt) && cycle.startAt > now) {
    candidates.push(cycle.startAt);
  }
  if (typeof cycle?.endAt === "number" && Number.isFinite(cycle.endAt) && cycle.endAt > now) {
    candidates.push(cycle.endAt);
  }
  for (const contract of contracts ?? []) {
    if (typeof contract.effectiveFrom === "number" && Number.isFinite(contract.effectiveFrom) && contract.effectiveFrom > now) {
      candidates.push(contract.effectiveFrom);
    }
    if (typeof contract.effectiveTo === "number" && Number.isFinite(contract.effectiveTo) && contract.effectiveTo > now) {
      candidates.push(contract.effectiveTo);
    }
  }
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

export function UsageWorkspace({ schoolId }: { schoolId: Id<"schools"> }) {
  const [now, setNow] = useState(() => Date.now());
  const allowance = useQuery(usage.getUsageWorkspace, { schoolId, now });
  const workspace = useQuery(usage.getPlatformEntitlementWorkspace, { schoolId });
  const commercial = useQuery(api.functions.academic.commercial.getCommercialWorkspace, { schoolId });

  const hasAllowance = allowance !== undefined;
  const hasActiveCycle = Boolean(allowance?.cycle);
  const nextBoundaryAt = useMemo(
    () => getNextUsageBoundary(now, allowance?.cycle, commercial?.contracts),
    [now, allowance?.cycle, commercial?.contracts],
  );

  useEffect(() => {
    if (!hasAllowance) return;
    const currentNow = Date.now();
    let delay: number;
    let targetTimestamp: number | null = null;
    if (nextBoundaryAt !== null) {
      const remaining = nextBoundaryAt - currentNow;
      if (remaining <= 0) {
        setNow(Math.trunc(Math.max(currentNow, nextBoundaryAt)));
        return;
      }
      if (remaining <= MAX_TIMEOUT_MS) {
        delay = remaining + 1;
        targetTimestamp = nextBoundaryAt;
      } else {
        delay = MAX_TIMEOUT_MS;
      }
    } else if (!hasActiveCycle) {
      delay = COARSE_FALLBACK_MS;
    } else {
      return;
    }

    const timer = window.setTimeout(() => {
      const firedAt = Date.now();
      setNow(targetTimestamp !== null ? Math.trunc(Math.max(firedAt, targetTimestamp)) : firedAt);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [hasActiveCycle, hasAllowance, nextBoundaryAt]);
  return <div className="space-y-4">
    {workspace && commercial && <EntitlementControls schoolId={schoolId} data={workspace} contracts={commercial.contracts} />}
    <p className="text-sm text-ui-fg-muted">Payment mode and school term apply to balances. Provider costs and allowances below have their own reporting periods.</p>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      <UsageCosts schoolId={schoolId} />
      <WorkspacePanel compact title="School allowances" description={allowance?.cycle ? `${utcDay(allowance.cycle.startAt)} to ${utcDay(allowance.cycle.endAt)} (UTC, end date excluded)` : undefined}>
        <div className="space-y-3 px-3 pb-3 text-sm sm:px-4">
          {!allowance || !workspace ? <p role="status">Loading school allowances…</p> : !allowance.cycle ? <p>No active allowance. A published limit or unpaid invoice does not grant usage.</p> : <>
            {allowance.closureRequired && <p className="rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-status-warning-fg">This cycle has ended. Review the balances and close it before starting another.</p>}
            <dl className="divide-y divide-ui-border border-y border-ui-border">
              {(Object.keys(meters) as (keyof typeof meters)[]).map(type => {
                const meter = allowance.meters.find(row => row.meterType === type);
                return <div key={type} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-2 py-2">
                  <dt className="font-bold">{meters[type]}</dt>
                  <dd className="text-right [overflow-wrap:anywhere]">
                    {type === "storage_bytes" ? workspace.storage.status === "missing_entitlement" ? "Unavailable" : <>{workspace.storage.status === "exhausted" ? "Limit reached" : `${mib(workspace.storage.availableBytes)} available`}<span className="block text-xs text-ui-fg-muted">{mib(workspace.storage.allocatedBytes)} allocated</span></> : !meter ? "No allowance" : <>
                      {allowance.closureRequired ? "Cycle ended" : type === "ai_tokens" && !allowance.aiGenerationAvailable ? "Generation unavailable" : `${meter.availableUnits.toLocaleString()} available`}
                      <span className="block text-xs text-ui-fg-muted">{meter.allocatedUnits.toLocaleString()} allocated · {meter.consumedUnits.toLocaleString()} used · {meter.reservedUnits.toLocaleString()} held</span>
                    </>}
                  </dd>
                </div>;
              })}
            </dl>
            <p className="text-xs text-ui-fg-muted">Held tokens are not confirmed use. Review unresolved attempts before closing this cycle. An OCR allowance does not enable provider OCR.</p>
          </>}
        </div>
      </WorkspacePanel>
    </div>
  </div>;
}
