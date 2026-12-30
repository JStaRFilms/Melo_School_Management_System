"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { getUserFacingErrorMessage } from "@school/shared";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";

const staffTransfers = api.functions.academic.staffTransfers;
type Transfers = FunctionReturnType<typeof staffTransfers.listTeacherBranchTransfers>;
type Transfer = Transfers["incoming"][number];

export function PendingTeacherTransfersSummary({ transfers, onOpen }: { transfers: Transfers; onOpen: () => void }) {
  return (
    <WorkspacePanel compact title="Pending branch transfers" action={
      <button type="button" className={`shrink-0 ${workspaceControlClass}`} aria-haspopup="dialog" onClick={onOpen}>Review transfers</button>
    }>
      <p className="px-3 pb-2.5 text-xs text-ui-fg-muted min-[721px]:px-[15px]">
        {transfers.incoming.length} incoming · {transfers.outgoing.length} outgoing. A pending request does not grant destination access.
      </p>
    </WorkspacePanel>
  );
}

export function PendingTeacherTransfers({ schoolId, transfers, canOnboard, canManageTransfers, onClose }: {
  schoolId: Id<"schools">;
  transfers: Transfers;
  canOnboard: boolean;
  canManageTransfers: boolean;
  onClose: () => void;
}) {
  const acceptTransfer = useMutation(staffTransfers.acceptTeacherBranchTransfer);
  const cancelTransfer = useMutation(staffTransfers.cancelTeacherBranchTransfer);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Id<"staffBranchTransfers">>();

  async function submit(item: Transfer, action: "accept" | "reject" | "cancel") {
    if (busy) return;
    setBusy(item.transferId);
    try {
      const args = { transferId: item.transferId, schoolId };
      if (action === "accept") {
        await acceptTransfer({ ...args, targetRole: "teacher", targetDisplayTitle: (titles[item.transferId] ?? item.targetDisplayTitle ?? "").trim() || "Teacher" });
        appToast.success("Transfer accepted");
      } else {
        await cancelTransfer(args);
        appToast.success(action === "reject" ? "Transfer rejected" : "Transfer cancelled");
      }
    } catch (error) {
      appToast.error(`Could not ${action} transfer`, { description: getUserFacingErrorMessage(error, "Try again.") });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <WorkspaceDialog title="Pending branch transfers" placement="right" wide scrollBody onClose={onClose} closeDisabled={Boolean(busy)}>
      <div className="space-y-5">
        {(["incoming", "outgoing"] as const).map(direction => {
          const incoming = direction === "incoming";
          const items = transfers[direction];
          if (!items.length) return null;
          return (
            <section key={direction} className="space-y-2">
              <h3 className="text-sm font-extrabold">{incoming ? "Incoming" : "Outgoing"}</h3>
              <ul className="divide-y divide-ui-border rounded-xl border border-ui-border">
                {items.map(item => (
                  <li key={item.transferId} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="break-words text-sm font-bold">{item.personName}</h4>
                        <p className="text-xs text-ui-fg-muted">{item.sourceSchoolName} → {item.destinationSchoolName} · {item.mode === "permanent_move" ? "Permanent move" : "Teach at both branches"}</p>
                      </div>
                      <StatusBadge label="Awaiting acceptance" tone="warning" borderStyle="dashed" />
                    </div>
                    {incoming && canOnboard && (
                      <label className="block space-y-1 text-xs font-semibold text-ui-fg-muted">
                        Branch title
                        <input className={workspaceInputClass} value={titles[item.transferId] ?? item.targetDisplayTitle ?? "Teacher"}
                          disabled={Boolean(busy)} onChange={event => setTitles(current => ({ ...current, [item.transferId]: event.target.value }))} />
                      </label>
                    )}
                    {((incoming && canOnboard) || canManageTransfers) && (
                      <div className="flex flex-wrap gap-2">
                        {incoming && canOnboard && <button type="button" className={workspacePrimaryClass} disabled={Boolean(busy)} onClick={() => void submit(item, "accept")}>Accept</button>}
                        {canManageTransfers && <button type="button" className={workspaceControlClass} disabled={Boolean(busy)} onClick={() => void submit(item, incoming ? "reject" : "cancel")}>{incoming ? "Reject" : "Cancel request"}</button>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {!transfers.incoming.length && !transfers.outgoing.length && <p role="status" className="text-sm text-ui-fg-muted">No pending branch transfers.</p>}
      </div>
    </WorkspaceDialog>
  );
}
