"use client";

import { useState } from "react";
import { useConvex, usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, workspaceControlClass } from "@school/ui";
import { CollectionsReadBoundary } from "../collections/collections-data";
import { OneOffBillDialog } from "./OneOffBillDialog";
import { billingRuns, runStatus, type BillPeriod, type BillRun } from "./one-off-bill";

const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" });
type Props = { schoolId: BillPeriod["schoolId"]; connected: boolean; onClose: () => void };

export function OneOffBillHistory(props: Props) {
  return <CollectionsReadBoundary fallback={retry => <WorkspaceDialog title="Bill issuance" placement="right" wide scrollBody onClose={props.onClose}>
    <p role="alert" className="mb-3 text-sm">We couldn’t check your bill requests. Check again before creating another batch.</p>
    <button type="button" className={workspaceControlClass} onClick={retry}>Check again</button>
  </WorkspaceDialog>}><History {...props} /></CollectionsReadBoundary>;
}

function History({ schoolId, connected, onClose }: Props) {
  const client = useConvex();
  const [opened, setOpened] = useState<{ run: BillRun; period?: BillPeriod }>();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const history = usePaginatedQuery(billingRuns.listBillingRuns, opened ? "skip" : { schoolId }, { initialNumItems: 10 });
  async function openRun(runId: BillRun["runId"]) {
    setOpening(true);
    setFailed(false);
    try {
      const run = await client.query(billingRuns.getBillingRun, { schoolId, runId });
      const { sessionId, termId } = run;
      let period: BillPeriod | undefined;
      try {
        // One class can disappear while the other classes and the reviewed period remain valid.
        for (const { classId } of run.classes) {
          const context = await client.query(api.functions.billing.getBillingClassContext, { schoolId, classId, sessionId, termId });
          if (context?.sessionName.trim() && context.termName.trim()) {
            period = { schoolId, sessionId, termId, sessionName: context.sessionName, termName: context.termName };
            break;
          }
        }
      } catch {
        // Keep the run readable even when its period cannot be verified.
      }
      setOpened({ run, period });
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  if (opened) return <OneOffBillDialog key={opened.run.runId} schoolId={schoolId} initialRun={opened.run} savedPeriod={opened.period}
    connected={connected} onClose={onClose} />;
  return <WorkspaceDialog title="Bill issuance" description="Open a saved review or check the outcome of an earlier request." onClose={onClose} placement="right" wide scrollBody>
    {(!connected || opening || history.status === "LoadingFirstPage" || history.status === "LoadingMore") && <p role="status" className="mb-2 text-sm text-ui-fg-muted">
      {!connected ? "Not connected. Reconnect to check your bill requests." : opening ? "Checking the selected request…" : "Loading bill requests…"}
    </p>}
    {failed && <p role="alert" className="text-sm">We couldn’t check that request. Choose it again before creating another batch.</p>}
    {history.status === "Exhausted" && history.results.length === 0 && <p className="text-sm">No saved bill requests found for this account.</p>}
    {history.results.length > 0 && <ul aria-label="Invoice history" className="grid gap-2">
      {history.results.map(item => {
        const waiting = item.state === "ready" || item.state === "review";
        const blocked = item.state === "finished" && item.blocked > 0;
        return <li key={item.runId}>
          <WorkspaceDetail title={item.name} description={date.format(item.savedAt)} titleContent={
            <span className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
              <StatusBadge label={runStatus(item)} tone={waiting ? "warning" : blocked ? "error" : item.state === "finished" ? "success" : "neutral"}
                borderStyle={waiting ? "dashed" : blocked || item.state === "stopped" ? "dotted" : "solid"} className="max-w-full !whitespace-normal" />
            </span>}>
            <p className="mb-2 text-xs font-semibold tabular-nums text-ui-fg-muted">{item.issued} issued · {item.pending} pending · {item.blocked} blocked</p>
            <button type="button" className={workspaceControlClass} aria-label={`Open request: ${item.name}`}
              disabled={!connected || opening} onClick={() => void openRun(item.runId)}>Open request</button>
          </WorkspaceDetail>
        </li>;
      })}
    </ul>}
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={workspaceControlClass} onClick={onClose}>Back to invoices</button>
      {history.status === "CanLoadMore" && <button type="button" className={workspaceControlClass} onClick={() => history.loadMore(10)}>Older requests</button>}
    </div>
  </WorkspaceDialog>;
}
