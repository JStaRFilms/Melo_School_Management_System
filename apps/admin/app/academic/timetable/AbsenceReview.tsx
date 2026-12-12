"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { PageHeader, StatusBadge, WorkspaceQueueRow, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { TeacherPicker } from "./TeacherPicker";
import { formatDay, isScheduleDay, slotTime, slotTitle, timetable, type Absence, type ScheduleScope, type TimetableOptions } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

export function AbsenceReview({ scope, day: initialDay, options, absence, onClose, onSaved }: {
  scope: ScheduleScope; day: string; options: TimetableOptions; absence?: Absence; onClose: () => void; onSaved: (day: string) => void;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { backButton.current?.focus(); }, []);
  const [day, setDay] = useState(initialDay);
  const [teacher, setTeacher] = useState<Id<"users"> | undefined>(absence?.teacherId);
  const client = useConvex();
  const setAbsence = useMutation(timetable.setTeacherAbsence);
  const current = useQuery(timetable.getTeacherDayAbsence, teacher && isScheduleDay(day) ? { ...scope, day, teacherId: teacher } : "skip");
  const actions = useTimetableReview({
    preview: (input: FunctionArgs<typeof timetable.previewSetTeacherAbsence>) => client.query(timetable.previewSetTeacherAbsence, input),
    save: (input, idempotencyKey) => setAbsence({ ...input, idempotencyKey }),
    sameImpact: (reviewed, latest) => reviewed.affectedSlotIds.length === latest.affectedSlotIds.length && latest.affectedSlotIds.every(id => reviewed.affectedSlotIds.includes(id)),
    onSaved: () => { appToast.success(absence ? "Absence withdrawn" : "Absence recorded"); onSaved(day); },
  });
  const { review, busy, issue } = actions;
  const related = useQuery(timetable.listDaySlots, review?.impact.affectedSlotIds.length ? {
    ...scope, day: review.input.day, paginationOpts: { cursor: null, numItems: 80 },
  } : "skip");
  const teacherName = options.teachers.find(row => row.id === teacher)?.label ?? absence?.teacherLabel ?? "Teacher unavailable";
  const stale = Boolean(review && current !== undefined && (current?.version ?? 0) !== review.input.expectedVersion);
  const unchanged = current !== undefined && (current?.absent ?? false) === !absence;
  const affected = related?.page.filter(row => review?.impact.affectedSlotIds.includes(row._id)) ?? [];
  return <>
    <PageHeader tone="first-bell" eyebrow="Academics / Timetable" title={absence ? "Withdraw absence" : "Record an absence"} description={isScheduleDay(day) ? formatDay(day) : undefined}
      actions={<button ref={backButton} type="button" className={workspaceControlClass} onClick={onClose} disabled={busy}>← Back to cover desk</button>} />
    <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3" aria-label="Absence details">
        <h2 className="text-lg font-extrabold">Absence details</h2>
        {absence ? <p className="border-y border-ui-border py-2 text-sm font-bold">{teacherName}</p> : <>
          <TeacherPicker label="Teacher" teachers={options.teachers} paging={options.teacherPaging} selected={teacher} disabled={busy} onSelect={id => { setTeacher(id); actions.reset(); }} />
          <label className="block text-xs font-bold">School date<input type="date" className={`${workspaceInputClass} mt-1`} value={day} disabled={busy} onChange={event => { setDay(event.target.value); actions.reset(); }} /></label>
          <p className="text-xs text-ui-fg-muted">One full school day. No cover is assigned automatically.</p>
        </>}
        {!review && <button type="button" className={workspacePrimaryClass} disabled={busy || !teacher || !isScheduleDay(day) || current === undefined || unchanged}
          onClick={() => { if (teacher) void actions.prepare({ ...scope, day, teacherId: teacher, expectedVersion: current?.version ?? 0, absent: !absence }); }}>{busy ? "Checking…" : absence ? "Review withdrawal" : "Review affected lessons"}</button>}
        {unchanged && <p role="status" className="text-sm">{absence ? "This absence has already been withdrawn." : "This teacher is already marked absent for this date."}</p>}
        {issue && <p role="alert" className="text-sm">{issue}</p>}
      </section>
      <section className="min-w-0 space-y-2 border-t border-ui-border pt-3 min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:pl-4 min-[900px]:pt-0" aria-label="Lessons affected">
        <h2 className="text-lg font-extrabold">Lessons affected</h2>
        {stale ? <><p role="alert" className="text-sm">This absence changed. Review the current details before confirming.</p><button type="button" className={workspaceControlClass} onClick={actions.reset} disabled={busy}>Review latest details</button></> : review ? <>
          <p className="text-sm text-ui-fg-muted">{review.impact.affectedSlotIds.length === 0 ? "No scheduled lessons are affected." : `${review.impact.affectedSlotIds.length} ${review.impact.affectedSlotIds.length === 1 ? "lesson" : "lessons"} affected.`}</p>
          {affected.length > 0 && <ul className="border-t border-ui-border">{affected.map(row => <WorkspaceQueueRow key={row._id} title={`${slotTime(row)} · ${slotTitle(row)}`} status={!absence && <StatusBadge label="Needs cover" tone="warning" />} action={null} />)}</ul>}
          {review.impact.affectedSlotIds.length > affected.length && <p className="text-xs text-ui-fg-muted" role="status">{related ? "Some affected lessons aren’t listed in this preview." : "Loading lesson details…"}</p>}
          {review.impact.conflicts.length > 0 && <p role="alert" className="text-sm text-status-warning-fg">Remove the affected cover assignments before changing this absence.</p>}
          <button type="button" className={workspacePrimaryClass} disabled={busy || review.impact.conflicts.length > 0} onClick={() => void actions.confirm()}>{busy ? "Confirming…" : absence ? "Confirm withdrawal" : "Record full-day absence"}</button>
        </> : <p className="text-sm text-ui-fg-muted">{absence ? "Check which lessons return to the scheduled teacher." : "Choose a teacher and a date to check which lessons will need cover."}</p>}
      </section>
    </div>
  </>;
}
