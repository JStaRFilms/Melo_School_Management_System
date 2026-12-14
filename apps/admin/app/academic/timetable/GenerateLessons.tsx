"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import { appToast } from "@school/shared/toast";
import { StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { formatDay, formatMinute, isScheduleDay } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

const weekly = api.functions.weeklyTimetable;
type Range = FunctionArgs<typeof weekly.previewGenerateLessons>;

export function GenerateLessons({ scope, setup, day, onClose }: { scope: Pick<Range, "schoolId" | "classId">;
  setup: FunctionReturnType<typeof weekly.getClassSetup>; day: string; onClose: () => void;
}) {
  const client = useConvex();
  const generate = useMutation(weekly.generateLessons);
  const [version] = useState(setup.pattern?.version ?? 0);
  const [selected, setSelected] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [issue, setIssue] = useState("");
  const flow = useTimetableReview({
    preview: async (args: Range) => ({ ...await client.query(weekly.previewGenerateLessons, args), conflicts: [] }),
    save: (args, idempotencyKey, impact) => generate({ ...args, idempotencyKey, reviewToken: impact.reviewToken,
      selectedKeys: selected, confirmed: true }),
    onSaved: (_args, result) => { appToast.success(`Added ${result.slotIds.length} dated ${result.slotIds.length === 1 ? "lesson" : "lessons"}`); onClose(); },
    confirmationError: "Lessons not confirmed. Try confirming again or check the dated timetable.",
  });
  const review = flow.review;
  return <WorkspaceDialog title="Add dated lessons" placement="right" wide onClose={onClose} closeDisabled={flow.busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const startDay = String(fields.get("start") ?? ""), endDay = String(fields.get("end") ?? "");
      if (!isScheduleDay(startDay) || !isScheduleDay(endDay) || endDay < startDay) { setIssue("Choose a last date on or after the first date."); return; }
      setIssue("");
      void flow.prepare({ ...scope, startDay, endDay, expectedVersion: version });
    }}>
      <fieldset hidden={Boolean(review)} disabled={flow.busy || Boolean(review)} className="space-y-3">
        <p className="text-sm">Choose up to 31 days. Existing dated lessons won’t be replaced.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">First date<input type="date" name="start" className={workspaceInputClass} defaultValue={day} required /></label>
          <label className="grid gap-1 text-sm font-semibold">Last date<input type="date" name="end" className={workspaceInputClass} defaultValue={day} required /></label>
        </div>
        <button className={workspacePrimaryClass}>Preview dated lessons</button>
      </fieldset>
      {review && <>
        <p className="text-sm">Select the new lessons to add. Lessons already added or with a clash cannot be selected.</p>
        {review.impact.proposals.length ? <ul className="divide-y divide-ui-border border-y border-ui-border">
          {review.impact.proposals.map(row => {
            const offering = setup.offerings.find(item => item.classSubjectId === row.classSubjectId);
            const title = `${formatDay(row.day, true)} · ${formatMinute(row.startMinute)} to ${formatMinute(row.endMinute)} · ${offering?.name ?? "Subject unavailable"}`;
            const checked = selected.includes(row.key);
            return <li key={row.key} className="flex min-h-11 flex-wrap items-center gap-2 py-2 text-sm">
              <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={checked}
                disabled={flow.busy || submitted || Boolean(row.previousSlotId) || row.conflicts.length > 0 || !checked && selected.length >= 240}
                onChange={event => setSelected(current => event.target.checked ? [...current, row.key] : current.filter(key => key !== row.key))} />
                <span>{title}<span className="block text-ui-fg-muted">{offering?.teachers.find(item => item.teacherId === row.teacherId)?.name ?? "Teacher unavailable"}</span></span>
              </label>
              {row.previousSlotId ? <StatusBadge label="Already added" /> : row.conflicts.length > 0 && <StatusBadge label="Timetable clash" tone="warning" />}
            </li>;
          })}
        </ul> : <p className="text-sm">No template lessons fall on these dates.</p>}
        {selected.length >= 240 && <p className="text-sm">You can add up to 240 lessons at a time.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} disabled={flow.busy || !selected.length} onClick={() => {
            setSubmitted(true); void flow.confirm();
          }}>{selected.length ? `Add ${selected.length} ${selected.length === 1 ? "lesson" : "lessons"}` : "Add selected lessons"}</button>
          <button type="button" className={workspaceControlClass} disabled={flow.busy} onClick={() => {
            setSelected([]); setSubmitted(false); flow.reset();
          }}>Back to dates</button>
        </div>
      </>}
      {flow.busy && <p role="status">{review ? "Adding dated lessons…" : "Checking dated lessons…"}</p>}
      {(issue || flow.issue) && <p role="alert" className="text-sm">{issue || flow.issue}</p>}
    </form>
  </WorkspaceDialog>;
}
