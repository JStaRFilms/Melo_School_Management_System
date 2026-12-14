"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspaceDetail, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { ListState } from "../OperationReview";
import { CreateDraft, DraftInspector } from "./RecurringDraftDialogs";
import { CreateSchedule, PayHistory, PauseSchedule, RateEditor, cadenceLabel, type PayGroup } from "./RecurringSetupDialogs";

const setup = api.functions.recurringPayrollSetup;
const drafts = api.functions.recurringPayrollDrafts;

export function RecurringPayroll({ schoolId, canManage }: { schoolId: Id<"schools">; canManage: boolean }) {
  const list = usePaginatedQuery(setup.listSchedules, { schoolId }, { initialNumItems: 20 });
  const [selectedId, setSelectedId] = useState<Id<"recurringPayrollSchedules"> | null>(null);
  const [create, setCreate] = useState(false);
  const group = list.results.find(row => row._id === selectedId);
  return <>
    <div className="grid items-start gap-3 md:grid-cols-[2fr_3fr]">
      <WorkspacePanel compact title="Pay groups" action={canManage && <button type="button" className={workspacePrimaryClass}
        onClick={() => setCreate(true)}>Create pay group</button>}>
        <ul>{list.results.map(schedule => <WorkspaceQueueRow key={schedule._id} title={schedule.name}
          detail={`${cadenceLabel[schedule.cadence]} · ${schedule.paused ? "Paused" : "Active"}`} status={null}
          action={<button type="button" className={workspaceControlClass} aria-label={`View ${schedule.name}`}
            aria-pressed={selectedId === schedule._id} onClick={() => setSelectedId(schedule._id)}>View</button>} />)}</ul>
        <ListState {...list} empty={!list.results.length} label="pay groups" />
      </WorkspacePanel>
      {group && <GroupDetails key={group._id} group={group} canManage={canManage} />}
    </div>
    {create && canManage && <CreateSchedule schoolId={schoolId} onClose={() => setCreate(false)} />}
  </>;
}

function GroupDetails({ group, canManage }: { group: PayGroup; canManage: boolean }) {
  const scope = { schoolId: group.schoolId, scheduleId: group._id };
  const payees = usePaginatedQuery(setup.listPayees, scope, { initialNumItems: 20 });
  const runs = usePaginatedQuery(drafts.listDrafts, scope, { initialNumItems: 20 });
  const [dialog, setDialog] = useState<"pause" | "add-rate" | "create-draft" | null>(null);
  const [payeeId, setPayeeId] = useState<Id<"recurringPayrollPayees"> | null>(null);
  const [draftId, setDraftId] = useState<Id<"recurringPayrollDrafts"> | null>(null);
  const payee = payees.results.find(row => row._id === payeeId);
  const close = () => setDialog(null);
  return <div className="grid gap-3">
    <WorkspaceDetail title={group.name} rows={[["Schedule", cadenceLabel[group.cadence]], ["First period starts", group.anchorDay],
      ["Status", group.paused ? "Paused" : "Active"]]}>
      {canManage && <button type="button" className={workspaceControlClass} onClick={() => setDialog("pause")}>
        {group.paused ? "Resume pay group" : "Pause pay group"}
      </button>}
    </WorkspaceDetail>
    <WorkspacePanel compact title="Payee rates" action={canManage && <button type="button" className={workspaceControlClass}
      onClick={() => setDialog("add-rate")}>Add payee rate</button>}>
      <ul>{payees.results.map(row => <WorkspaceQueueRow key={row._id} title={row.name ?? "Staff name unavailable"}
        detail={row.payeeKind === "bus_driver" ? "Bus driver" : "Staff"} status={null}
        action={<button type="button" className={workspaceControlClass} aria-label={`View pay history for ${row.name ?? "staff member"}`}
          onClick={() => setPayeeId(row._id)}>Pay history</button>} />)}</ul>
      <ListState {...payees} empty={!payees.results.length} label="payees" />
    </WorkspacePanel>
    <WorkspacePanel compact title="Draft pay runs" description={group.paused ? "Resume this group to prepare new drafts." : "Drafts are prepared by staff, not sent for payment."}
      action={canManage && !group.paused && <button type="button" className={workspacePrimaryClass}
        onClick={() => setDialog("create-draft")}>Prepare draft</button>}>
      <ul>{runs.results.map(run => <WorkspaceQueueRow key={run._id} title={`${run.periodStartDay} to ${run.periodEndDay}`}
        detail={`${run.payeeCount} staff · ${run.reviewCount} need review · ${run.excludedCount} excluded${run.crossMonth ? " · Spans two months" : ""}`}
        status={<StatusBadge label={run.discarded ? "Discarded" : "Draft"} borderStyle={run.discarded ? "dotted" : "dashed"} />}
        action={<button type="button" className={workspaceControlClass} aria-label={`View ${run.discarded ? "discarded " : ""}draft starting ${run.periodStartDay}`}
          onClick={() => setDraftId(run._id)}>View</button>} />)}</ul>
      <ListState {...runs} empty={!runs.results.length} label="drafts" />
    </WorkspacePanel>
    {canManage && dialog === "pause" && <PauseSchedule group={group} onClose={close} />}
    {canManage && dialog === "add-rate" && <RateEditor group={group} onClose={close} />}
    {canManage && dialog === "create-draft" && <CreateDraft group={group} payees={payees} onClose={close} />}
    {payee && <PayHistory group={group} payee={payee} canManage={canManage} onClose={() => setPayeeId(null)} />}
    {draftId && <DraftInspector group={group} draftId={draftId} canManage={canManage} onClose={() => setDraftId(null)} />}
  </div>;
}
