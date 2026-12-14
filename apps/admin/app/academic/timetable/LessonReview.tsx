"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { PageHeader, WorkspaceDetail, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { TeacherPicker } from "./TeacherPicker";
import { formatDay, formatMinute, isScheduleDay, minuteFromInput, slotTime, slotTitle, timetable, type Lesson, type ScheduleLocation, type ScheduleScope, type TimetableOptions } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

export function LessonReview({ scope, options, location, day: initialDay, slot, onClose }: {
  scope: ScheduleScope; options: TimetableOptions; location: ScheduleLocation; day: string; slot?: Lesson; onClose: () => void;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { backButton.current?.focus(); }, []);
  const [day, setDay] = useState(initialDay);
  const [classId, setClassId] = useState<Id<"classes"> | undefined>(slot?.classId ?? location.classId ?? options.classes[0]?.id);
  const [teacherId, setTeacherId] = useState(slot?.teacherId ?? location.teacherId);
  const [subjectId, setSubjectId] = useState(slot?.subjectId);
  const [start, setStart] = useState(slot ? formatMinute(slot.startMinute) : "");
  const [end, setEnd] = useState(slot ? formatMinute(slot.endMinute % 1440) : "");
  const client = useConvex();
  const save = useMutation(timetable.saveSlot);
  const availableClass = options.classes.some(row => row.id === classId);
  const needsSelectedTeacher = teacherId && !options.teachers.some(row => row.id === teacherId);
  const selectedTeacher = useQuery(timetable.getTimetableTeacher, needsSelectedTeacher ? { ...scope, teacherId } : "skip");
  const teachers = selectedTeacher ? [selectedTeacher, ...options.teachers] : options.teachers;
  const subjects = useQuery(timetable.listTimetableSubjects, classId && availableClass ? { ...scope, classId } : "skip");
  const current = useQuery(timetable.getTimetableSlot, slot ? { ...scope, day: slot.day, slotId: slot._id } : "skip");
  const stale = Boolean(slot && current !== undefined && current?.version !== slot.version);
  const actions = useTimetableReview({
    preview: (input: FunctionArgs<typeof timetable.previewSaveSlot>) => client.query(timetable.previewSaveSlot, input),
    save: (input, idempotencyKey) => save({ ...input, idempotencyKey }),
    sameImpact: (reviewed, latest) => reviewed.next.version === latest.next.version,
    onSaved: input => { appToast.success(input.cancelled ? "Lesson cancelled" : "Lesson saved"); onClose(); },
  });
  const { review, busy, issue } = actions;
  const startMinute = minuteFromInput(start);
  const endMinute = end === "00:00" && startMinute !== null && startMinute > 0 ? 1440 : minuteFromInput(end);
  const valid = isScheduleDay(day) && classId && teacherId && subjectId && subjects?.options.some(row => row.id === subjectId) &&
    teachers.some(row => row.id === teacherId) && startMinute !== null && endMinute !== null && endMinute > startMinute;

  function reviewLesson() {
    if (!valid || !classId || !teacherId || !subjectId || startMinute === null || endMinute === null || stale) return;
    void actions.prepare({ ...scope, ...(slot ? { slotId: slot._id } : {}), expectedVersion: slot?.version ?? 0, day, classId,
      subjectId, teacherId, startMinute, endMinute, cancelled: false });
  }
  function reviewCancellation() {
    if (!slot || stale) return;
    void actions.prepare({ ...scope, slotId: slot._id, expectedVersion: slot.version, day: slot.day, classId: slot.classId,
      subjectId: slot.subjectId, teacherId: slot.teacherId, startMinute: slot.startMinute, endMinute: slot.endMinute, cancelled: true });
  }

  return <>
    <PageHeader tone="first-bell" eyebrow="Academics / Timetable" title={slot ? "Edit a dated lesson" : "Add a dated lesson"}
      actions={<button ref={backButton} type="button" className={workspaceControlClass} disabled={busy} onClick={onClose}>← Back to timetable</button>} />
    <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
    {stale ? <p role="alert" className="text-sm">This lesson changed. Return to the timetable and open the current lesson again.</p> : <section aria-label="Class, subject and teacher" className="space-y-3">
      <h2 className="text-lg font-extrabold">Class, subject and teacher</h2>
      {review ? <WorkspaceDetail title={review.input.cancelled ? "Review cancellation" : "Review lesson"} rows={[
        ["Class", options.classes.find(row => row.id === review.input.classId)?.label ?? slot?.classLabel ?? "Class unavailable"],
        ["Subject", subjects?.options.find(row => row.id === review.input.subjectId)?.label ?? slot?.subjectLabel ?? "Subject unavailable"],
        ["Teacher", teachers.find(row => row.id === review.input.teacherId)?.label ?? slot?.teacherLabel ?? "Teacher unavailable"],
        ["School date", formatDay(review.input.day)],
        ["Time", `${formatMinute(review.input.startMinute)}–${formatMinute(review.input.endMinute)}`],
      ]}>
        {review.impact.conflicts.length > 0 ? <p role="alert" className="mt-2 text-sm text-status-warning-fg">The class or teacher already has a lesson at that time. Choose different details.</p> : null}
      </WorkspaceDetail> : <form id="dated-lesson-form" className="grid gap-3 text-xs font-bold" onSubmit={event => { event.preventDefault(); reviewLesson(); }}>
        <label>School date<input type="date" className={`${workspaceInputClass} mt-1`} value={day} onChange={event => setDay(event.target.value)} disabled={busy} required /></label>
        <label>Class<select className={`${workspaceInputClass} mt-1`} value={classId ?? ""} disabled={busy} onChange={event => { setClassId(options.classes.find(row => row.id === event.target.value)?.id); setSubjectId(undefined); }} required>
          <option value="">Choose a class</option>{options.classes.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select></label>
        <label>Subject<select className={`${workspaceInputClass} mt-1`} value={subjectId ?? ""} disabled={busy || !subjects} onChange={event => setSubjectId(subjects?.options.find(row => row.id === event.target.value)?.id)} required>
          <option value="">{!classId ? "Choose a class first" : !subjects ? "Loading subjects…" : subjects.options.length ? "Choose a subject" : "No offered subjects"}</option>
          {subjects?.options.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select></label>
        {subjects?.limitReached && <p role="status" className="text-ui-fg-muted">Some of this class’s subjects aren’t listed.</p>}
        <TeacherPicker label="Teacher" teachers={teachers} paging={options.teacherPaging} selected={teacherId} disabled={busy} onSelect={setTeacherId} />
        <div className="grid grid-cols-2 gap-2">
          <label>Start time<input type="time" className={`${workspaceInputClass} mt-1`} value={start} onChange={event => setStart(event.target.value)} disabled={busy} required /></label>
          <label>End time<input type="time" className={`${workspaceInputClass} mt-1`} value={end} onChange={event => setEnd(event.target.value)} disabled={busy} required /></label>
        </div>
        {startMinute !== null && endMinute !== null && endMinute <= startMinute && <p role="alert" className="text-status-error-fg">End time must be after start time.</p>}
      </form>}
      {issue && <p role="alert" className="text-sm">{issue}</p>}
      <div className="flex flex-wrap gap-2">
        {review ? <>
          <button type="button" className={workspacePrimaryClass} disabled={busy || review.impact.conflicts.length > 0} onClick={() => void actions.confirm()}>{busy ? "Confirming…" : review.input.cancelled ? "Cancel lesson" : "Save lesson"}</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={actions.reset}>Back to lesson details</button>
        </> : <>
          <button type="submit" form="dated-lesson-form" className={workspacePrimaryClass} disabled={busy || !valid || Boolean(slot && current === undefined)}>{busy ? "Checking…" : "Review lesson"}</button>
          {slot && <button type="button" className={workspaceControlClass} disabled={busy || current === undefined} onClick={reviewCancellation}>Review cancellation</button>}
        </>}
      </div>
      {slot && !review && <p className="text-xs text-ui-fg-muted">Scheduled: {slotTitle(slot)}, {slotTime(slot)}.</p>}
    </section>}
    <section className="space-y-2 border-t border-ui-border pt-3 min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:pl-4 min-[900px]:pt-0">
      <h2 className="text-lg font-extrabold">One calendar date</h2>
      <p className="text-sm text-ui-fg-muted">Subjects come from the selected class. The timetable checks for class and teacher clashes before saving.</p>
    </section>
    </div>
  </>;
}
