"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspacePanel } from "@school/ui";
import { utcDay } from "./display";
import { UsageCosts } from "./UsageCosts";
import { EntitlementControls } from "./EntitlementControls";

const usage = api.functions.academic.usageEntitlements;
const meters = { storage_bytes: "File storage", ai_tokens: "AI tokens", ocr_pages: "OCR pages" } as const;
function mib(bytes: number) { return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`; }

export function UsageWorkspace({ schoolId }: { schoolId: Id<"schools"> }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const allowance = useQuery(usage.getUsageWorkspace, { schoolId, now });
  const workspace = useQuery(usage.getPlatformEntitlementWorkspace, { schoolId });
  const commercial = useQuery(api.functions.academic.commercial.getCommercialWorkspace, { schoolId });
  return <div className="space-y-4">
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
    {workspace && commercial && <EntitlementControls schoolId={schoolId} data={workspace} contracts={commercial.contracts} />}
  </div>;
}
