"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatDateGBDay } from "@school/shared/format";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass } from "@school/ui";
import { formatNaira } from "@/opsFinanceUi";

const list = api.functions.opsFinance.listOpsProcurementLogs;
export type Purchase = FunctionReturnType<typeof list>["page"][number];

const statuses = {
  pending: { label: "Pending review", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "error" },
} as const;

export function PurchaseList({ schoolId, review }: {
  schoolId: Id<"schools">;
  review?: { personId: string; onSelect: (purchase: Purchase) => void };
}) {
  const { results, status, loadMore } = usePaginatedQuery(list,
    { schoolId, ...(review ? { approvalStatus: "pending" } : {}) }, { initialNumItems: 20 });
  const [detail, setDetail] = useState<Purchase | null>(null);
  const selected = detail && results.find(row => row._id === detail._id);
  return <WorkspacePanel compact title={review ? "Submitted purchases" : "Recent purchases"}
    description={review ? "Approval does not send money." : "Newest first"}>
    {status === "LoadingFirstPage" ? <p role="status" className="p-3 text-sm text-ui-fg-muted">Loading purchases…</p>
      : !results.length ? <p className="p-3 text-sm text-ui-fg-muted">{review ? "No purchases awaiting review." : "No purchases logged yet."}</p>
      : <ul>
        {results.map(purchase => {
          const own = review?.personId === purchase.loggedByPersonId;
          return <WorkspaceQueueRow key={purchase._id} title={purchase.itemName}
            detail={`${purchase.supplier} · ${purchase.category} · ${formatDateGBDay(purchase.loggedAt)}`}
            status={<span className="grid justify-items-end gap-1">
              <strong className="text-xs tabular-nums">{formatNaira(purchase.totalMinor)}</strong>
              {own ? <span className="max-w-32 text-right text-xs text-ui-fg-muted">You logged this. Another reviewer is needed.</span>
                : <StatusBadge {...statuses[purchase.approvalStatus]} />}
            </span>}
            action={!own && <button type="button" className={workspaceControlClass} aria-haspopup="dialog"
              aria-label={`${review ? "Review" : "View"} ${purchase.itemName}`} onClick={() => review ? review.onSelect(purchase) : setDetail(purchase)}>
              {review ? "Review" : "View"}
            </button>} />;
        })}
      </ul>}
    {(status === "CanLoadMore" || status === "LoadingMore") && <div className="border-t border-ui-border p-3">
      <button type="button" className={workspaceControlClass} disabled={status === "LoadingMore"} onClick={() => loadMore(20)}>Load more purchases</button>
    </div>}
    {selected && <WorkspaceDialog title="Purchase details" placement="right" onClose={() => setDetail(null)}>
      <PurchaseDetails purchase={selected} />
    </WorkspaceDialog>}
  </WorkspacePanel>;
}

export function PurchaseDetails({ purchase }: { purchase: Purchase }) {
  return <WorkspaceDetail title={purchase.itemName} description={statuses[purchase.approvalStatus].label} rows={[
    ["Supplier", purchase.supplier], ["Category", purchase.category], ["Quantity", purchase.quantity],
    ["Unit price", formatNaira(purchase.unitPriceMinor)], ["Total", formatNaira(purchase.totalMinor)],
    ["Receipt note or reference", purchase.notes ?? "Not entered"],
    ["Logged", formatDateGBDay(purchase.loggedAt)],
    ...(purchase.reviewReason ? [["Review reason", purchase.reviewReason] satisfies [string, string]] : []),
  ]} />;
}
