"use client";

import { useEffect } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspacePanel } from "@school/ui";
import { formatNaira } from "./display";

const pageSize = 5;
const metrics = [
  ["activeBillableStudents", "Active billable students"],
  ["expectedSaasKobo", "Expected subscription revenue"],
  ["collectedKobo", "Collected so far"],
  ["netBalanceOwedKobo", "Remaining owed"],
  ["convenienceMarginKobo", "Recorded convenience fees"],
] as const;

export function RevenueOverview() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.functions.academic.splitBilling.getPlatformRevenueOverviewPage,
    {},
    { initialNumItems: pageSize },
  );
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(pageSize);
  }, [status, loadMore]);

  return <WorkspacePanel compact title="Revenue overview" description="Each active school is counted in its current payment mode and billing period. Period dates may differ by school.">
    {status !== "Exhausted" ? <p role="status" className="px-4 pb-4 text-sm text-ui-fg-muted">Loading revenue totals for active schools…</p> :
      (["live", "test"] as const).map(mode => {
        const pages = results.filter(page => page.mode === mode);
        const schoolCount = pages.reduce((sum, page) => sum + page.schoolCount, 0);
        const incompleteCount = pages.reduce((sum, page) => sum + page.incompleteSchoolCount, 0);
        const label = mode === "live" ? "Live" : "Test";
        return <section key={mode} aria-label={`${label} revenue`} className="grid gap-2 border-t border-ui-border px-4 py-3">
          <div className="flex items-center gap-2">
            <StatusBadge label={label} tone={mode === "live" ? "info" : "neutral"} borderStyle={mode === "live" ? "solid" : "dashed"} />
            {schoolCount > 0 && <span className="text-xs text-ui-fg-muted">{schoolCount.toLocaleString()} {schoolCount === 1 ? "school" : "schools"}</span>}
          </div>
          {schoolCount === 0 ? <p className="text-sm text-ui-fg-muted">No active schools in {label} mode.</p> : <>
            {incompleteCount > 0 && <p className="text-sm text-status-warning-fg">Partial totals. Full figures are unavailable for {incompleteCount.toLocaleString()} {incompleteCount === 1 ? "school" : "schools"}.</p>}
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {metrics.map(([key, title]) => {
                const value = pages.reduce((sum, page) => sum + page[key], 0);
                return <div key={key} className="min-w-0 [overflow-wrap:anywhere]">
                  <dt className="text-xs text-ui-fg-muted">{title}</dt>
                  <dd className="text-sm font-bold tabular-nums">{key === "activeBillableStudents" ? value.toLocaleString() : formatNaira(value)}</dd>
                </div>;
              })}
            </dl>
          </>}
        </section>;
      })}
  </WorkspacePanel>;
}
