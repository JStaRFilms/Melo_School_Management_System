"use client";

import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspacePanel } from "@school/ui";
import { currencyAmount } from "./display";

export function UsageCosts({ schoolId }: { schoolId: Id<"schools"> }) {
  const data = useQuery(api.functions.academic.metering.getPlatformUsageCosts, { schoolId });
  return <WorkspacePanel compact title="Recorded provider costs" description="This school only. Up to 100 recent records, not a term total. Currencies are not combined.">
    <div className="space-y-3 px-3 pb-3 text-sm sm:px-4">
      <p className="text-ui-fg-muted">These are expenses to Melo, not school charges or revenue. An unsuccessful task may still cost money.</p>
      {!data ? <p role="status">Loading provider costs…</p> : data.rows.length === 0 ? <p>No cost records for this school. Spend is unknown, not zero.</p> : <>
        <ul className="divide-y divide-ui-border border-y border-ui-border">{data.rows.map(row => <li className="py-3 [overflow-wrap:anywhere]" key={row._id}>
          <div className="flex flex-wrap justify-between gap-2">
            <div className="min-w-0"><p className="font-bold">{row.provider} · {row.model}</p><p className="text-xs text-ui-fg-muted">{row.outcome === "succeeded" ? "Completed" : row.outcome === "failed" ? "Failed" : "Outcome unknown"}</p></div>
            <p className="font-bold tabular-nums">{currencyAmount(row.costMinor, row.currency)} · {row.currency}</p>
          </div>
          <details className="mt-1 text-xs text-ui-fg-muted">
            <summary className="w-fit cursor-pointer py-2 font-bold text-ui-accent-fg">View usage record</summary>
            <p>Input tokens: {row.inputTokens?.toLocaleString() ?? "Unknown"} · Output tokens: {row.outputTokens?.toLocaleString() ?? "Unknown"}</p>
            <p>Pages: {row.pages?.toLocaleString() ?? "Unknown"} · Bytes: {row.bytes?.toLocaleString() ?? "Unknown"}</p>
            <p>Operation {row.operationId} · {new Date(row.measuredAt).toISOString()}</p>
          </details>
        </li>)}</ul>
        {data.truncated && <p className="text-ui-fg-muted">Older cost records are not shown.</p>}
      </>}
    </div>
  </WorkspacePanel>;
}
