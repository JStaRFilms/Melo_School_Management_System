"use client";

import { useState } from "react";
import { useConvex, usePaginatedQuery } from "convex/react";
import { WorkspaceDialog, workspaceControlClass } from "@school/ui";
import { CollectionsReadBoundary } from "../collections/collections-data";
import { OneOffBillDialog } from "./OneOffBillDialog";
import { billingRuns, runStatus, type BillPeriod, type BillRun } from "./one-off-bill";

const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" });
type Props = { schoolId: BillPeriod["schoolId"]; connected: boolean; onClose: () => void };

export function OneOffBillHistory(props: Props) {
  return <CollectionsReadBoundary fallback={retry => <WorkspaceDialog title="Bill issuance" onClose={props.onClose}>
    <p role="alert" className="mb-3 text-sm">We couldn’t check your bill requests. Check again before creating another batch.</p>
    <button type="button" className={workspaceControlClass} onClick={retry}>Check again</button>
  </WorkspaceDialog>}><History {...props} /></CollectionsReadBoundary>;
}

function History({ schoolId, connected, onClose }: Props) {
  const client = useConvex();
  const [run, setRun] = useState<BillRun>();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const history = usePaginatedQuery(billingRuns.listBillingRuns, run ? "skip" : { schoolId }, { initialNumItems: 10 });
  async function openRun(runId: BillRun["runId"]) {
    setOpening(true);
    setFailed(false);
    try {
      setRun(await client.query(billingRuns.getBillingRun, { schoolId, runId }));
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  if (run) return <OneOffBillDialog key={run.runId} schoolId={schoolId} initialRun={run} connected={connected} onClose={onClose} />;
  return <WorkspaceDialog title="Bill issuance" description="Open a saved review or check the outcome of an earlier request." onClose={onClose} placement="right" wide scrollBody>
    {(!connected || opening || history.status === "LoadingFirstPage" || history.status === "LoadingMore") && <p role="status" className="mb-2 text-sm text-ui-fg-muted">
      {!connected ? "Not connected. Reconnect to check your bill requests." : opening ? "Checking the selected request…" : "Loading bill requests…"}
    </p>}
    {failed && <p role="alert" className="text-sm">We couldn’t check that request. Choose it again before creating another batch.</p>}
    {history.status === "Exhausted" && history.results.length === 0 && <p className="text-sm">No saved bill requests found for this account.</p>}
    <ul className="divide-y divide-ui-border">
      {history.results.map(item => <li key={item.runId} className="py-2">
        <button type="button" className={`${workspaceControlClass} w-full flex-col items-start justify-center gap-1 break-words py-2 text-left`}
          disabled={!connected || opening} onClick={() => void openRun(item.runId)}>
          <strong>{item.name}</strong>
          <span className="text-ui-fg-muted">{date.format(item.savedAt)} · {runStatus(item)} · {item.issued} issued · {item.pending} pending · {item.blocked} blocked</span>
        </button>
      </li>)}
    </ul>
    {history.status === "CanLoadMore" && <button type="button" className={`${workspaceControlClass} mt-2`} onClick={() => history.loadMore(10)}>Older requests</button>}
  </WorkspaceDialog>;
}
