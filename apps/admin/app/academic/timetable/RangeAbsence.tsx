"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ReasonSelect, readMinute, readReason, reasonLabels, TimeField } from "./attendanceFields";
import { TeacherPicker } from "./TeacherPicker";
import { formatDay, formatMinute, isScheduleDay, type ScheduleScope, type TimetableOptions } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

const absences = api.functions.teacherAbsences;

export function RangeAbsence({ scope, day, options, onClose, onSaved }: { scope: ScheduleScope; day: string; options: TimetableOptions;
  onClose: () => void; onSaved: (day: string) => void;
}) {
  const client = useConvex();
  const save = useMutation(absences.recordTeacherAbsenceRange);
  const [teacher, setTeacher] = useState<Id<"users">>();
  const [partial, setPartial] = useState(false);
  const [formIssue, setFormIssue] = useState("");
  const flow = useTimetableReview({
    preview: async (args: FunctionArgs<typeof absences.previewTeacherAbsenceRange>) => {
      const checked = await client.query(absences.previewTeacherAbsenceRange, args);
      return { ...checked, conflicts: checked.days.flatMap(row => row.conflicts) };
    },
    save: (args, idempotencyKey) => save({ ...args, idempotencyKey }),
    sameImpact: (first, latest) => JSON.stringify(first.days) === JSON.stringify(latest.days),
    onSaved: args => onSaved(args.startDay),
    confirmationError: "Absence not confirmed. Try confirming again or check recorded absences.",
  });
  const review = flow.review;
  const label = options.teachers.find(row => row.id === teacher)?.label;
  return <WorkspaceDialog title="Record a date range or partial absence" placement="right" wide onClose={onClose} closeDisabled={flow.busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const startDay = String(data.get("start") ?? ""), endDay = String(data.get("end") ?? "");
      const startMinute = partial ? readMinute(data, "from") : undefined;
      const endMinute = partial ? readMinute(data, "to") : undefined;
      if (!teacher || !isScheduleDay(startDay) || !isScheduleDay(endDay) || endDay < startDay ||
        partial && (startMinute === undefined || endMinute === undefined || endMinute <= startMinute)) {
        setFormIssue("Choose a teacher, valid dates and an end time after the start time for a partial day."); return;
      }
      setFormIssue("");
      void flow.prepare({ ...scope, teacherId: teacher, startDay, endDay, startMinute, endMinute, reasonCategory: readReason(data),
        reasonNote: String(data.get("note") ?? "").trim() || undefined });
    }}>
      <fieldset hidden={Boolean(review)} disabled={flow.busy || Boolean(review)} className="space-y-3">
        <TeacherPicker label="Teacher" teachers={options.teachers} paging={options.teacherPaging} selected={teacher} onSelect={setTeacher} disabled={flow.busy} />
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">First day<input name="start" type="date" className={workspaceInputClass} defaultValue={day} required /></label>
          <label className="grid gap-1 text-sm font-semibold">Last day<input name="end" type="date" className={workspaceInputClass} defaultValue={day} required /></label>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={partial} onChange={event => setPartial(event.target.checked)} />Apply the same time window on each day</label>
        {partial && <div className="grid gap-2 sm:grid-cols-2"><TimeField name="from" label="From" required /><TimeField name="to" label="Until (24:00 for midnight)" required endOfDay /></div>}
        <ReasonSelect />
        <label className="grid gap-1 text-sm font-semibold">Note (optional)<textarea name="note" className={workspaceInputClass} maxLength={300} /></label>
        <button className={workspacePrimaryClass} disabled={!teacher}>Preview absence</button>
      </fieldset>
      {review && <>
        <WorkspaceDetail title={label ?? "Teacher"} rows={[["Dates", `${formatDay(review.input.startDay, true)} to ${formatDay(review.input.endDay, true)}`],
          ["Time", review.input.startMinute === undefined || review.input.endMinute === undefined ? "All day"
            : `${formatMinute(review.input.startMinute)} to ${formatMinute(review.input.endMinute)} each day`],
          ["Reason", reasonLabels[review.input.reasonCategory]],
          ...(review.input.reasonNote ? [["Note", review.input.reasonNote]] satisfies [string, string][] : [])]} />
        <ul className="divide-y divide-ui-border border-y border-ui-border text-sm">
          {review.impact.days.map(row => <li key={row.day} className="py-2">
            <p className="font-bold">{formatDay(row.day, true)}{row.existing?.absent ? " · Replaces recorded absence" : ""}</p>
            {row.affectedSlots.length ? <ul className="pl-4">{row.affectedSlots.map(slot => <li key={slot.slotId}>
              {formatMinute(slot.startMinute)} to {formatMinute(slot.endMinute)} · {options.classes.find(klass => klass.id === slot.classId)?.label ?? "Class unavailable"} · {slot.coverage === "uncovered" ? "Needs cover" : "Cover assigned"}
            </li>)}</ul> : <p>No scheduled lessons affected.</p>}
            {row.conflicts.length > 0 && <p role="alert">Remove or reassign {row.conflicts.length} conflicting cover {row.conflicts.length === 1 ? "assignment" : "assignments"} before saving.</p>}
          </li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={flow.busy || review.impact.conflicts.length > 0} onClick={() => void flow.confirm()}>Save absence</button>
          <button type="button" className={workspaceControlClass} disabled={flow.busy} onClick={flow.reset}>Back to absence details</button>
        </div>
      </>}
      {flow.busy && <p role="status">{review ? "Saving absence…" : "Checking affected lessons…"}</p>}
      {(formIssue || flow.issue) && <p role="alert" className="text-sm">{formIssue || flow.issue}</p>}
    </form>
  </WorkspaceDialog>;
}
