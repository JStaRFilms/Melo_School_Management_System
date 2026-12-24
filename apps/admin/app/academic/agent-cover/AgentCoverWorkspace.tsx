"use client";

import { useState } from "react";
import Link from "next/link";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { ADMIN_COVER_DESK_PATH } from "@school/shared";
import { PageHeader, StatusBadge, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass } from "@school/ui";
import { formatDay, formatMinute, type ScheduleScope } from "../timetable/schedule";
import { ProposalReview, proposalTitle } from "./ProposalReview";
import { CredentialsPanel } from "./CredentialsPanel";

const proposals = api.functions.agentCover;
const pageSize = 20;
export type Proposal = FunctionReturnType<typeof proposals.listProposals>["page"][number];
export type ProposalDetails = FunctionReturnType<typeof proposals.getProposalDetails>;

export function AgentCoverWorkspace({ scope }: { scope: ScheduleScope }) {
  const pilot = useQuery(proposals.getPilotStatus, scope);
  const queue = usePaginatedQuery(proposals.listProposals, { ...scope, status: "pending" }, { initialNumItems: pageSize });
  const [dialog, setDialog] = useState<Proposal | "credentials">();
  return <>
    <PageHeader tone="first-bell" eyebrow="Academics / Class cover" title="Cover assistant"
      description="Review Class Cover proposals before they change the timetable."
      actions={<><Link href={ADMIN_COVER_DESK_PATH} className={workspaceControlClass}>Cover desk</Link>
        <button type="button" className={workspaceControlClass} disabled={!pilot} aria-haspopup="dialog" onClick={() => setDialog("credentials")}>Agent credentials</button></>} />
    {!pilot ? <p role="status">Checking pilot status…</p> : <>
      <WorkspacePanel compact title={pilot.enabled ? "Class Cover only" : "Pilot off"}>
        <p className="p-3 text-sm text-ui-fg-muted">{pilot.enabled
          ? "Connected agents can propose cover for one dated lesson at a time. Only an authorized staff member can approve a timetable change."
          : "Agents can’t send new proposals and staff can’t approve them while the pilot is off. You can still reject pending proposals or assign cover in the Cover desk."}</p>
      </WorkspacePanel>
      <WorkspacePanel compact title="Awaiting review">
        {queue.status === "LoadingFirstPage" ? <p role="status" className="p-3">Loading proposals…</p> : queue.results.length ?
          <ul>{queue.results.map(row => <ProposalRow key={row._id} scope={scope} row={row} open={() => setDialog(row)} />)}</ul> :
          <p className="p-3 text-sm text-ui-fg-muted">No cover proposals are waiting for review.</p>}
        {(queue.status === "CanLoadMore" || queue.status === "LoadingMore") && <div className="p-3"><button type="button" className={workspaceControlClass}
          disabled={queue.status === "LoadingMore"} onClick={() => queue.loadMore(pageSize)}>Load more proposals</button></div>}
      </WorkspacePanel>
    </>}
    {pilot && dialog === "credentials" && <CredentialsPanel scope={scope} enabled={pilot.enabled} onClose={() => setDialog(undefined)} />}
    {pilot && dialog && dialog !== "credentials" && <ProposalReview scope={scope} row={dialog} enabled={pilot.enabled} onClose={() => setDialog(undefined)} />}
  </>;
}

function ProposalRow({ scope, row, open }: { scope: ScheduleScope; row: Proposal; open: () => void }) {
  const inlineDetails = row.details;
  const fetchedDetails = useQuery(
    proposals.getProposalDetails,
    inlineDetails ? "skip" : { ...scope, proposalId: row._id },
  );
  const details = inlineDetails ?? fetchedDetails;
  const lesson = details?.lesson;
  return <WorkspaceQueueRow title={details ? proposalTitle(details.lesson) : "Loading lesson…"}
    detail={details && `${lesson ? `${formatDay(lesson.day, true)} · ${formatMinute(lesson.startMinute)} · ` : ""}${details.substituteName ?? "Substitute name unavailable"}`}
    status={<StatusBadge label="Pending" tone="warning" />}
    action={<button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={open}>Review proposal</button>} />;
}
