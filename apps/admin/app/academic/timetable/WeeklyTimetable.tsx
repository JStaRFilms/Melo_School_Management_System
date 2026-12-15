"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { TimeField, readMinute } from "./attendanceFields";
import { formatMinute, type ScheduleScope, type TimetableOptions } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";
import { GenerateLessons } from "./GenerateLessons";

const weekly = api.functions.weeklyTimetable;
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
type Setup = FunctionReturnType<typeof weekly.getClassSetup>;
type PatternInput = FunctionArgs<typeof weekly.previewSavePattern>;
type Allocation = PatternInput["allocations"][number];
type DraftAllocation = Omit<Allocation, "slots"> & { slots: (Allocation["slots"][number] & { fieldId: string })[] };

export function WeeklyTimetable({ scope, options, selected, day, onSelect }: {
  scope: ScheduleScope; options: TimetableOptions; selected?: PatternInput["classId"]; day: string;
  onSelect: (id: PatternInput["classId"]) => void;
}) {
  const [dialog, setDialog] = useState<"edit" | "generate">();
  const classScope = selected ? { ...scope, classId: selected } : null;
  const setup = useQuery(weekly.getClassSetup, classScope ?? "skip");
  const offerings = new Map(setup?.offerings.map(row => [row.classSubjectId, row]));
  const slots = (setup?.pattern?.allocations ?? []).flatMap(row => {
    const offering = offerings.get(row.classSubjectId);
    const name = offering?.name ?? "Subject unavailable";
    const teacher = offering?.teachers.find(item => item.teacherId === row.teacherId)?.name ?? "Assigned teacher unavailable";
    return row.slots.map(slot => ({ ...slot, name, teacher }));
  });
  slots.sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  return <>
    <label className="grid max-w-sm gap-1 text-sm font-semibold">Class<select className={workspaceInputClass} value={selected ?? ""}
      onChange={event => {
        const klass = options.classes.find(row => row.id === event.target.value);
        if (klass) onSelect(klass.id);
      }}>
      {!options.classes.length && <option value="">No classes available</option>}
      {options.classes.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select></label>
    <WorkspacePanel title="Weekly template" compact>
      <div className="space-y-2 p-3 text-sm">
        <p className="text-ui-fg-muted">Saving a template doesn’t change the dated timetable. Review the dates before adding lessons.</p>
        {!selected ? <p>Choose an active class to set up a timetable.</p> : !setup ? <p role="status">Loading weekly template…</p> : <>
          {!setup.offerings.length && <p>No active subjects are offered to this class.</p>}
          {slots.length ? <ul className="divide-y divide-ui-border border-t border-ui-border">{slots.map(slot => <li className="py-2" key={`${slot.weekday}:${slot.startMinute}`}>
            <span className="font-bold">{weekdays[slot.weekday]} · {formatMinute(slot.startMinute)} to {formatMinute(slot.endMinute)}</span> · {slot.name}
            <span className="block text-ui-fg-muted">{slot.teacher}</span>
          </li>)}</ul> : <p>{setup.pattern ? "No lesson times in this template." : "No template saved for this class."}</p>}
        </>}
      </div>
      {setup && (setup.offerings.length > 0 || setup.pattern) && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ui-border px-3 py-2.5">
        <button type="button" className={slots.length ? workspaceControlClass : workspacePrimaryClass} aria-haspopup="dialog" onClick={() => setDialog("edit")}>{setup.pattern ? "Edit template" : "Create template"}</button>
        {slots.length > 0 && <button type="button" className={workspacePrimaryClass} aria-haspopup="dialog" onClick={() => setDialog("generate")}>Add dated lessons</button>}
      </div>}
    </WorkspacePanel>
    {classScope && setup && dialog === "edit" && <TemplateEditor scope={classScope} setup={setup} onClose={() => setDialog(undefined)} />}
    {classScope && setup?.pattern && dialog === "generate" && <GenerateLessons scope={classScope} setup={setup} day={day} onClose={() => setDialog(undefined)} />}
  </>;
}

function TemplateEditor({ scope, setup, onClose }: { scope: Pick<PatternInput, "schoolId" | "classId">; setup: Setup; onClose: () => void }) {
  const client = useConvex();
  const save = useMutation(weekly.savePattern);
  const [opened] = useState(setup);
  const [allocations, setAllocations] = useState<DraftAllocation[]>(() => (opened.pattern?.allocations ?? []).map(row => ({ ...row,
    slots: row.slots.map((slot, position) => ({ ...slot, fieldId: `${row.classSubjectId}-${position}` })),
  })));
  const [subject, setSubject] = useState("");
  const [issue, setIssue] = useState("");
  const flow = useTimetableReview({
    preview: async (args: PatternInput) => ({ ...await client.query(weekly.previewSavePattern, args), conflicts: [] }),
    save: (args, idempotencyKey) => save({ ...args, idempotencyKey }),
    onSaved: () => { appToast.success("Weekly template saved"); onClose(); },
    confirmationError: "Template save not confirmed. Try confirming again or check the saved template.",
  });
  const review = flow.review;
  function update(index: number, patch: Partial<DraftAllocation>) {
    setAllocations(current => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return <WorkspaceDialog title="Edit weekly template" placement="right" wide onClose={onClose} closeDisabled={flow.busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const next = allocations.map(row => ({ ...row, slots: row.slots.map(({ fieldId, startMinute, endMinute }) => ({
        weekday: Number(fields.get(`day-${fieldId}`)),
        startMinute: readMinute(fields, `from-${fieldId}`) ?? startMinute,
        endMinute: readMinute(fields, `to-${fieldId}`) ?? endMinute,
      })) }));
      if (next.some(row => row.slots.some(slot => slot.startMinute >= slot.endMinute))) { setIssue("Set each lesson’s end time after its start time."); return; }
      setIssue("");
      void flow.prepare({ ...scope, allocations: next, expectedVersion: opened.pattern?.version ?? 0 });
    }}>
      <fieldset hidden={Boolean(review)} disabled={flow.busy || Boolean(review)} className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid flex-1 gap-1 text-sm font-semibold">Subject to add<select className={workspaceInputClass} value={subject} onChange={event => setSubject(event.target.value)}>
            <option value="">Choose a subject</option>
            {opened.offerings.filter(row => !allocations.some(item => item.classSubjectId === row.classSubjectId)).map(row => <option key={row.classSubjectId} value={row.classSubjectId}>{row.name}</option>)}
          </select></label>
          <button type="button" className={workspaceControlClass} disabled={!subject} onClick={() => {
            const offering = opened.offerings.find(row => row.classSubjectId === subject);
            if (offering) setAllocations(current => [...current, { classSubjectId: offering.classSubjectId, weeklyMinutes: 60, slots: [] }]);
            setSubject("");
          }}>Add subject</button>
        </div>
        {allocations.map((row, index) => {
          const offering = opened.offerings.find(item => item.classSubjectId === row.classSubjectId);
          return <section key={row.classSubjectId} className="space-y-2 border-t border-ui-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{offering?.name ?? "Subject unavailable"}</h3>
              <button type="button" className={workspaceControlClass} onClick={() => setAllocations(current => current.filter(item => item.classSubjectId !== row.classSubjectId))}>Remove subject</button></div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold">Assigned teacher<select className={workspaceInputClass} value={row.teacherId ?? ""} required={row.slots.length > 0}
                onChange={event => update(index, { teacherId: offering?.teachers.find(item => item.teacherId === event.target.value)?.teacherId })}>
                <option value="">No teacher selected</option>
                {offering?.teachers.map(item => <option key={item.teacherId} value={item.teacherId}>{item.name}</option>)}
              </select></label>
              <label className="grid gap-1 text-sm font-semibold">Weekly target in minutes<input className={workspaceInputClass} type="number" min="1" max="10080" value={row.weeklyMinutes}
                required onChange={event => update(index, { weeklyMinutes: Number(event.target.value) })} /></label>
            </div>
            {row.slots.map(slot => <div key={slot.fieldId} className="grid items-end gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold">Lesson day<select name={`day-${slot.fieldId}`} className={workspaceInputClass} defaultValue={slot.weekday}>
                {weekdays.map((day, value) => <option key={day} value={value}>{day}</option>)}
              </select></label>
              <TimeField label="Starts" name={`from-${slot.fieldId}`} initial={slot.startMinute} required />
              <TimeField label="Ends (24:00 for midnight)" name={`to-${slot.fieldId}`} initial={slot.endMinute} required endOfDay />
              <button type="button" className={workspaceControlClass} onClick={() => update(index, { slots: row.slots.filter(item => item.fieldId !== slot.fieldId) })}>Remove lesson</button>
            </div>)}
            <button type="button" className={workspaceControlClass}
              onClick={() => update(index, { slots: [...row.slots, { fieldId: crypto.randomUUID(), weekday: 1, startMinute: 480, endMinute: 540 }] })}>Add lesson time</button>
          </section>;
        })}
        <button className={workspacePrimaryClass}>Preview template</button>
      </fieldset>
      {review && <>
        <ul className="divide-y divide-ui-border border-y border-ui-border text-sm">
          {review.impact.weekly.map(row => {
            const offering = opened.offerings.find(item => item.classSubjectId === row.classSubjectId);
            return <li key={row.classSubjectId} className="py-2"><strong>{offering?.name}</strong>
              <p>{offering?.teachers.find(item => item.teacherId === row.teacherId)?.name ?? "No teacher selected"}</p>
              <p>{row.placedMinutes} of {row.weeklyMinutes} minutes scheduled · {row.unfilledMinutes} minutes unfilled</p>
              <ul>{row.slots.map(slot => <li key={`${slot.weekday}:${slot.startMinute}`}>{weekdays[slot.weekday]} · {formatMinute(slot.startMinute)} to {formatMinute(slot.endMinute)}</li>)}</ul>
            </li>;
          })}
        </ul>
        <p className="text-sm">{review.impact.weekly.length ? "Dated lessons will stay unchanged." : "This removes all subjects and times from the template. Dated lessons will stay unchanged."}</p>
        <div className="flex flex-wrap gap-2"><button type="button" className={workspacePrimaryClass} disabled={flow.busy} onClick={() => void flow.confirm()}>Save template</button>
          <button type="button" className={workspaceControlClass} disabled={flow.busy} onClick={flow.reset}>Back to template</button></div>
      </>}
      {flow.busy && <p role="status">{review ? "Saving template…" : "Checking template…"}</p>}
      {(issue || flow.issue) && <p role="alert" className="text-sm">{issue || flow.issue}</p>}
    </form>
  </WorkspaceDialog>;
}
