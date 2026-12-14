"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspaceDialog, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ReasonSelect, readMinute, readReason, TimeField } from "./attendanceFields";
import { formatMinute, isScheduleDay, todayInSchool, type ScheduleScope } from "./schedule";

const staff = api.functions.staffAttendance;
const pageSize = 30;
const statuses = { present: "Present", late: "Late", absent: "Absent", no_clock_in: "No clock-in" } as const;
type Arrival = FunctionReturnType<typeof staff.listStaffDailyArrivals>["page"][number];
type Rules = FunctionReturnType<typeof staff.getStaffArrivalRules>;

function useAttendanceChange(onSaved: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const last = useRef<{ intent: string; key: string }>(undefined);
  async function save(input: object, commit: (key: string) => Promise<unknown>, message: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError("");
    const intent = JSON.stringify(input);
    if (last.current?.intent !== intent) last.current = { intent, key: crypto.randomUUID() };
    try {
      await commit(last.current.key);
      last.current = undefined;
      onSaved(message);
    } catch (error) {
      setError(error instanceof ConvexError && typeof error.data === "string" ? error.data : "The change wasn’t confirmed. Check the latest attendance before trying again.");
    } finally { inFlight.current = false; setBusy(false); }
  }
  return { busy, error, save };
}

export function StaffArrivals({ scope, day, onDay, canEdit }: { scope: ScheduleScope; day: string; onDay: (day: string) => void; canEdit: boolean }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [editor, setEditor] = useState<Arrival | "rules">();
  const [notice, setNotice] = useState("");
  const daily = useQuery(staff.listStaffDailyArrivals, { ...scope, day, paginationOpts: { cursor, numItems: pageSize } });
  const rules = useQuery(staff.getStaffArrivalRules, scope);
  const clockIn = useMutation(staff.recordStaffClockIn);
  const clockOut = useMutation(staff.recordStaffClockOut);
  const clock = useAttendanceChange(setNotice);
  const today = rules ? todayInSchool(rules.timezone) : null;
  const formatClock = (at?: number) => at === undefined ? "Not recorded" : new Intl.DateTimeFormat("en-GB", {
    timeZone: rules?.timezone, hour: "2-digit", minute: "2-digit",
  }).format(at);
  function record(direction: "in" | "out") {
    if (!rules || day !== todayInSchool(rules.timezone)) return;
    setNotice("");
    void clock.save({ day, direction }, idempotencyKey => (direction === "in" ? clockIn : clockOut)({ ...scope, idempotencyKey }),
      direction === "in" ? "Your clock-in was recorded." : "Your clock-out was recorded.");
  }
  return <>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm font-semibold">School date<input type="date" className={workspaceInputClass} value={day}
        onChange={event => { if (isScheduleDay(event.target.value)) onDay(event.target.value); }} /></label>
      {today === day && <>
        <button type="button" className={workspacePrimaryClass} disabled={clock.busy} onClick={() => record("in")}>Clock me in</button>
        <button type="button" className={workspaceControlClass} disabled={clock.busy} onClick={() => record("out")}>Clock me out</button>
      </>}
      {rules && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setEditor("rules")}>Arrival rules</button>}
    </div>
    {clock.busy && <p role="status">Recording your attendance…</p>}
    {clock.error && <p role="alert">{clock.error}</p>}
    {notice && <p role="status">{notice}</p>}
    <WorkspacePanel title="Daily arrivals" compact>
      {daily === undefined || rules === undefined ? <p className="p-3" role="status">Loading staff arrivals…</p> : <>
        <div className="flex flex-wrap gap-2 p-3">
          <StatusBadge label={`${daily.counts.present} present`} tone="success" />
          <StatusBadge label={`${daily.counts.late} late`} tone="warning" />
          <StatusBadge label={`${daily.counts.absent} absent`} tone="error" />
          <StatusBadge label={`${daily.counts.noClockIn} without a clock-in`} />
        </div>
        {daily.counts.limitReached && <p role="status" className="px-3 text-sm">The list and totals do not include all staff.</p>}
        {daily.page.length ? <ul>{daily.page.map(row => <WorkspaceQueueRow key={row.staffUserId} title={row.name}
          detail={`In: ${formatClock(row.clockInAt)} · Out: ${formatClock(row.clockOutAt)}`}
          status={<StatusBadge label={statuses[row.status]} tone={row.status === "absent" ? "error" : row.status === "late" ? "warning" : row.status === "present" ? "success" : "neutral"} />}
          action={canEdit && <button type="button" className={workspaceControlClass} aria-haspopup="dialog" onClick={() => setEditor(row)}>Edit attendance</button>} />)}</ul>
          : <p className="p-3 text-sm text-ui-fg-muted">{cursor ? "No more staff on this page." : "No staff to show for this date."}</p>}
        {(cursor || !daily.isDone) && <div className="flex gap-2 p-3">
          {cursor && <button type="button" className={workspaceControlClass} onClick={() => setCursor(null)}>First page</button>}
          {!daily.isDone && <button type="button" className={workspaceControlClass} onClick={() => setCursor(daily.continueCursor)}>Next page</button>}
        </div>}
      </>}
    </WorkspacePanel>
    {editor && rules && <ArrivalEditor scope={scope} day={day} canEdit={canEdit} rules={rules} editor={editor}
      onClose={() => setEditor(undefined)} onSaved={message => { setNotice(message); setEditor(undefined); }} />}
  </>;
}

function ArrivalEditor({ scope, day, editor, rules, canEdit, onClose, onSaved }: { scope: ScheduleScope; day: string; editor: Arrival | "rules";
  rules: Rules; canEdit: boolean; onClose: () => void; onSaved: (text: string) => void;
}) {
  const annotate = useMutation(staff.annotateStaffAttendanceDay);
  const update = useMutation(staff.updateStaffArrivalRules);
  // Keep the version the user opened, rather than silently saving over another editor.
  const [openedRules] = useState(rules);
  const change = useAttendanceChange(onSaved);
  return <WorkspaceDialog title={editor === "rules" ? "Arrival rules" : "Edit attendance"} description={editor === "rules" ? rules.timezone : editor.name}
    placement="right" onClose={onClose} closeDisabled={change.busy}>
    {editor === "rules" && !canEdit ? <dl className="space-y-2 text-sm">
      <div><dt>Expected arrival</dt><dd>{formatMinute(rules.expectedArrivalMinute)}</dd></div>
      <div><dt>Grace period</dt><dd>{rules.lateGraceMinutes} minutes</dd></div>
      <div><dt>Missing clock-in cutoff</dt><dd>{rules.absentCutoffMinute === undefined ? "Not set" : formatMinute(rules.absentCutoffMinute)}</dd></div>
    </dl> : <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      if (editor === "rules") {
        const expectedArrivalMinute = readMinute(fields, "arrival");
        if (expectedArrivalMinute === undefined) return;
        const input = { ...scope, expectedVersion: openedRules.version, expectedArrivalMinute, lateGraceMinutes: Number(fields.get("grace")), absentCutoffMinute: readMinute(fields, "cutoff") };
        void change.save(input, idempotencyKey => update({ ...input, idempotencyKey }), "Arrival rules saved.");
      } else {
        const status = fields.get("status");
        if (status !== "present" && status !== "late" && status !== "absent") return;
        const input: Omit<FunctionArgs<typeof staff.annotateStaffAttendanceDay>, "idempotencyKey"> = {
          ...scope, day, staffUserId: editor.staffUserId, expectedVersion: editor.version, status,
          reasonCategory: readReason(fields), reasonNote: String(fields.get("note") ?? "").trim() || undefined };
        void change.save(input, idempotencyKey => annotate({ ...input, idempotencyKey }), "Attendance saved.");
      }
    }}>
      <fieldset disabled={change.busy} className="space-y-3">
        {editor === "rules" ? <>
          <TimeField label="Expected arrival" name="arrival" initial={openedRules.expectedArrivalMinute} required />
          <label className="grid gap-1 text-sm font-semibold">Grace period in minutes<input className={workspaceInputClass} name="grace" type="number" min="0" max="1439" defaultValue={openedRules.lateGraceMinutes} required /></label>
          <TimeField label="Missing clock-in cutoff (optional)" name="cutoff" initial={openedRules.absentCutoffMinute} />
          <p className="text-sm text-ui-fg-muted">A missing clock-in is not a recorded absence.</p>
        </> : <>
          <label className="grid gap-1 text-sm font-semibold">Attendance<select name="status" className={workspaceInputClass} defaultValue={editor.status === "no_clock_in" ? "" : editor.status} required>
            <option value="" disabled>Choose attendance</option><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option>
          </select></label>
          <ReasonSelect initial={editor.reasonCategory} />
          <label className="grid gap-1 text-sm font-semibold">Note (optional)<textarea name="note" className={workspaceInputClass} defaultValue={editor.reasonNote} maxLength={300} /></label>
          <p className="text-sm text-ui-fg-muted">This edits attendance only. Use Cover desk to record an absence that affects lessons.</p>
        </>}
        <button className={workspacePrimaryClass}>{change.busy ? "Saving…" : editor === "rules" ? "Save rules" : "Save attendance"}</button>
      </fieldset>
      {change.error && <p role="alert" className="text-sm">{change.error}</p>}
    </form>}
  </WorkspaceDialog>;
}
