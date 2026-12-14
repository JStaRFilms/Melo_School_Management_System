"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDetail, WorkspaceDialog, WorkspaceQueueRow, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { AbsenceReview } from "./AbsenceReview";
import { CoverSuggestions } from "./CoverSuggestions";
import { RangeAbsence } from "./RangeAbsence";
import { LoadMoreTeachers, TeacherPicker } from "./TeacherPicker";
import { formatDay, slotTime, slotTitle, timetable, type Absence, type Lesson, type ScheduleScope, type TimetableOptions } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

const pageSize = 48;

export function CoverDesk({ scope, day, options, slotId, selectSlot, selectDay, heading }: {
  scope: ScheduleScope; day: string; options: TimetableOptions; slotId: string | null;
  selectSlot: (slotId?: string) => void; selectDay: (day: string) => void; heading: ReactNode;
}) {
  const [absenceReview, setAbsenceReview] = useState<{ row?: Absence }>();
  const [dialog, setDialog] = useState<"range" | "suggestions">();
  const recordButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!absenceReview && returnFocus.current) { returnFocus.current = false; recordButton.current?.focus(); }
  }, [absenceReview]);
  function closeAbsence() { returnFocus.current = true; setAbsenceReview(undefined); }
  const slots = usePaginatedQuery(timetable.listDaySlots, { ...scope, day }, { initialNumItems: pageSize });
  const absences = usePaginatedQuery(timetable.listDayAbsences, { ...scope, day }, { initialNumItems: pageSize });
  const selected = useQuery(timetable.getTimetableSlot, slotId ? { ...scope, day, slotId } : "skip");
  const uncovered = slots.results.filter(slot => slot.needsCover);
  const assignments = slots.results.filter(slot => !slot.cancelled && !slot.needsCover && slot.coverTeacherId);
  const absenceRows = absences.results.filter(row => row.absent);
  const suggestionBatch = slots.results.filter(row => !row.cancelled).slice(0, 100);
  if (absenceReview) return <AbsenceReview scope={scope} day={day} options={options} absence={absenceReview.row}
    onClose={closeAbsence} onSaved={date => { closeAbsence(); if (date !== day) selectDay(date); }} />;
  return <>
    {heading}
    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-ui-border py-2">
      <div className="flex flex-wrap gap-2">
        {slots.status === "Exhausted" && <StatusBadge label={`${uncovered.length} uncovered ${uncovered.length === 1 ? "lesson" : "lessons"}`} tone={uncovered.length ? "warning" : "neutral"} />}
        {absences.status === "Exhausted" && <StatusBadge label={`${absenceRows.length} recorded ${absenceRows.length === 1 ? "absence" : "absences"}`} />}
      </div>
      <div className="flex flex-wrap gap-2">
        {!options.teachers.length && <LoadMoreTeachers paging={options.teacherPaging} />}
        <button ref={recordButton} type="button" className={workspaceControlClass} onClick={() => setAbsenceReview({})} disabled={!options.teachers.length}>+ Record absence</button>
        <button type="button" className={workspaceControlClass} aria-haspopup="dialog" disabled={!options.teachers.length} onClick={() => setDialog("range")}>Date range or partial absence</button>
        <button type="button" className={workspaceControlClass} aria-haspopup="dialog" disabled={!suggestionBatch.some(row => !row.coverTeacherId)} onClick={() => setDialog("suggestions")}>Suggested cover</button>
      </div>
    </div>
    <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3" aria-label="Manual cover queue">
        <div>
          <h2 className="text-lg font-extrabold">Slots needing cover</h2>
          {slots.status === "LoadingFirstPage" ? <p role="status" className="text-sm text-ui-fg-muted">Loading the cover queue…</p> : uncovered.length ?
            <ul className="border-t border-ui-border">{uncovered.map(row => <CoverRow row={row} key={row._id} selectSlot={selectSlot} />)}</ul> :
            <p className="border-t border-ui-border py-2 text-sm text-ui-fg-muted">{slots.status === "Exhausted" ? "No lessons need cover on this date." : "No uncovered lessons in the loaded rows."}</p>}
        </div>
        <div>
          <h2 className="text-lg font-extrabold">Cover assignments</h2>
          {assignments.length ? <ul className="border-t border-ui-border">{assignments.map(row => <CoverRow row={row} key={row._id} selectSlot={selectSlot} />)}</ul> : slots.status === "Exhausted" ? <p className="border-t border-ui-border py-2 text-sm text-ui-fg-muted">No cover assigned on this date.</p> : null}
        </div>
        {(slots.status === "CanLoadMore" || slots.status === "LoadingMore") && <button type="button" className={workspaceControlClass} disabled={slots.status === "LoadingMore"} onClick={() => slots.loadMore(pageSize)}>{slots.status === "LoadingMore" ? "Loading lessons…" : "Load more lessons"}</button>}
      </section>
      <section className="min-w-0 space-y-2 border-t border-ui-border pt-3 min-[900px]:border-l min-[900px]:border-t-0 min-[900px]:pl-4 min-[900px]:pt-0" aria-label="Recorded absences">
        <h2 className="text-lg font-extrabold">Recorded absences</h2>
        {absences.status === "LoadingFirstPage" ? <p role="status" className="text-sm text-ui-fg-muted">Loading absences…</p> : absenceRows.length ?
          <ul className="border-t border-ui-border">{absenceRows.map(row => <WorkspaceQueueRow key={row._id}
            title={row.teacherLabel ?? "Teacher unavailable"} detail={formatDay(day, true)} status={null}
            action={<button type="button" className={workspaceControlClass} onClick={() => setAbsenceReview({ row })}>Withdraw</button>} />)}</ul> :
          <p className="text-sm text-ui-fg-muted">{absences.status === "Exhausted" ? "No absences recorded on this date." : "No active absences in the loaded rows."}</p>}
        {(absences.status === "CanLoadMore" || absences.status === "LoadingMore") && <button type="button" className={workspaceControlClass} disabled={absences.status === "LoadingMore"} onClick={() => absences.loadMore(pageSize)}>{absences.status === "LoadingMore" ? "Loading absences…" : "Load more absences"}</button>}
        {absenceRows.length > 0 && <p className="text-sm text-ui-fg-muted">Remove any assigned cover before withdrawing an absence.</p>}
      </section>
    </div>
    {slotId && selected === undefined && <p role="status">Loading the selected lesson…</p>}
    {slotId && selected === null && <p role="status">The selected lesson is no longer available on this date. <button type="button" className={workspaceControlClass} onClick={() => selectSlot()}>Clear selection</button></p>}
    {selected && !dialog && <CoverReview key={selected._id} slot={selected} scope={scope} options={options} lessons={slots.results} onClose={() => selectSlot()} />}
    {dialog === "range" && <RangeAbsence scope={scope} day={day} options={options} onClose={() => setDialog(undefined)} onSaved={date => {
      appToast.success("Absence recorded"); setDialog(undefined); if (date !== day) selectDay(date);
    }} />}
    {dialog === "suggestions" && <CoverSuggestions scope={scope} day={day} lessons={suggestionBatch} onClose={() => setDialog(undefined)} />}
  </>;
}

function CoverRow({ row, selectSlot }: { row: Lesson; selectSlot: (id: string) => void }) {
  return <WorkspaceQueueRow title={`${slotTime(row)} · ${slotTitle(row)}`}
    detail={`${row.teacherLabel ?? "Teacher unavailable"} · Scheduled teacher`}
    status={row.needsCover ? <StatusBadge label="Needs cover" tone="warning" /> : <StatusBadge label={`Cover: ${row.coverTeacherLabel ?? "Teacher unavailable"}`} tone="success" />}
    action={<button aria-haspopup="dialog" type="button" className={workspaceControlClass} onClick={() => selectSlot(row._id)}>{row.needsCover ? "Review cover" : "View assignment"}</button>} />;
}

function CoverReview({ slot, options, scope, lessons, onClose }: {
  slot: Lesson; options: TimetableOptions; scope: ScheduleScope; lessons: Lesson[]; onClose: () => void;
}) {
  const client = useConvex();
  const assign = useMutation(timetable.assignCover);
  const [teacher, setTeacher] = useState<Id<"users">>();
  const actions = useTimetableReview({
    preview: (input: FunctionArgs<typeof timetable.previewAssignCover>) => client.query(timetable.previewAssignCover, input),
    save: (input, idempotencyKey) => assign({ ...input, idempotencyKey }),
    sameImpact: (reviewed, latest) => reviewed.current.version === latest.current.version,
    onSaved: input => { appToast.success(input.coverTeacherId ? "Cover assigned" : "Cover removed"); onClose(); },
  });
  const { review, issue, busy } = actions;
  const stale = Boolean(review && review.input.expectedVersion !== slot.version);
  const candidates = options.teachers.filter(row => row.id !== slot.teacherId && row.id !== slot.coverTeacherId);
  const name = candidates.find(row => row.id === review?.input.coverTeacherId)?.label;
  function prepare(coverTeacherId: Id<"users"> | null) {
    void actions.prepare({ ...scope, slotId: slot._id, expectedVersion: slot.version, coverTeacherId });
  }
  return <WorkspaceDialog title="Review cover" description={slotTitle(slot)} placement="right" wide onClose={onClose} closeDisabled={busy}>
    <div className="space-y-3">
      <WorkspaceDetail title={slot.subjectLabel ?? "Dated lesson"} rows={[
        ["Class", slot.classLabel ?? "Class unavailable"], ["School date", formatDay(slot.day)], ["Time", slotTime(slot)],
        ["Scheduled teacher", slot.teacherLabel ?? "Teacher unavailable"],
        ...(slot.coverTeacherId ? [["Assigned cover", slot.coverTeacherLabel ?? "Teacher unavailable"] as [string, string]] : []),
      ]} />
      {stale ? <div className="space-y-2"><p role="alert" className="text-sm">This lesson changed while you were reviewing it. The details above are current.</p><button className={workspaceControlClass} type="button" disabled={busy} onClick={actions.reset}>Review latest details</button></div> : review ? <>
        {review.impact.conflicts.length ? <div role="alert" className="rounded-lg border border-dashed border-status-warning-fg bg-status-warning-bg p-2 text-sm">
          <p>{name ?? "This teacher"} already has a lesson at that time.</p>
          <ul className="mt-1 list-disc pl-5">{lessons.filter(row => review.impact.conflicts.includes(row._id)).map(row => <li key={row._id}>{slotTime(row)} · {slotTitle(row)}</li>)}</ul>
        </div> : <p role="status" className="text-sm">{review.input.coverTeacherId ? `No clash found for ${name ?? "this teacher"}.` : "Removing cover puts this lesson back in the uncovered queue if it still needs cover."}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy || review.impact.conflicts.length > 0} onClick={() => void actions.confirm()}>{busy ? "Confirming…" : review.input.coverTeacherId ? "Assign cover" : "Remove cover"}</button>
          <button type="button" className={workspaceControlClass} disabled={busy} onClick={actions.reset}>Back to cover details</button>
        </div>
      </> : <>
        <TeacherPicker label="Substitute teacher" teachers={candidates} paging={options.teacherPaging} selected={teacher} disabled={busy} onSelect={setTeacher} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={busy || !teacher} onClick={() => { if (teacher) prepare(teacher); }}>{busy ? "Checking…" : "Check teacher availability"}</button>
          {slot.coverTeacherId && <button type="button" className={workspaceControlClass} disabled={busy} onClick={() => prepare(null)}>Review cover removal</button>}
        </div>
      </>}
      {issue && <p role="alert" className="text-sm">{issue}</p>}
      <p className="text-xs text-ui-fg-muted">Cover applies to this lesson only. It doesn’t send a message or change gradebook permissions.</p>
    </div>
  </WorkspaceDialog>;
}
