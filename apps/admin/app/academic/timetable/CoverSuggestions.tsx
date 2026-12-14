"use client";

import { useConvex, useMutation } from "convex/react";
import { useState } from "react";
import { api } from "@school/convex/_generated/api";
import { appToast } from "@school/shared/toast";
import { WorkspaceDialog, WorkspaceQueueRow, workspacePrimaryClass } from "@school/ui";
import { formatDay, slotTime, slotTitle, type Lesson, type ScheduleScope } from "./schedule";
import { useTimetableReview } from "./useTimetableReview";

const cover = api.functions.coverSuggestions;

export function CoverSuggestions({ scope, day, lessons, onClose }: { scope: ScheduleScope; day: string; lessons: Lesson[]; onClose: () => void }) {
  const client = useConvex();
  const apply = useMutation(cover.applyAutoCoverSuggestions);
  const [snapshot] = useState(lessons);
  const [selected, setSelected] = useState<Lesson["_id"][]>([]);
  const [submitted, setSubmitted] = useState(false);
  const flow = useTimetableReview({
    preview: async (slotIds: Lesson["_id"][]) => ({ ...await client.query(cover.previewAutoCoverSuggestions, { ...scope, day, slotIds }), conflicts: [] }),
    save: (_ids, idempotencyKey, impact) => apply({ ...scope, day, idempotencyKey, approved: true,
      assignments: impact.suggestions.filter(row => selected.includes(row.slotId))
        .map(({ slotId, coverTeacherId, expectedVersion }) => ({ slotId, coverTeacherId, expectedVersion })) }),
    onSaved: (_ids, result) => { appToast.success(`Cover assigned for ${result.slotIds.length} ${result.slotIds.length === 1 ? "lesson" : "lessons"}`); onClose(); },
    confirmationError: "Cover assignments not confirmed. Try confirming again or check the Cover desk.",
  });
  const review = flow.review?.impact;
  return <WorkspaceDialog title="Suggested cover" description={formatDay(day)} placement="right" wide onClose={onClose} closeDisabled={flow.busy}>
    <div className="space-y-3">
      {flow.busy && <p role="status">{review ? "Confirming cover assignments…" : "Checking available teachers…"}</p>}
      {flow.issue && <p role="alert" className="text-sm">{flow.issue}</p>}
      {!review && !flow.busy && <button type="button" className={workspacePrimaryClass} onClick={() => void flow.prepare(snapshot.map(row => row._id))}>Check available teachers</button>}
      {review && <>
        <p className="text-sm">The check looks at up to 100 lessons loaded in the Cover desk. Select the cover you want to assign. Existing assignments stay in place.</p>
        {review.limitReached && <p role="status" className="text-sm">The check could not include every record. Review any remaining lessons in the Cover desk.</p>}
        {!!review.unassignableSlots.length && <p className="text-sm">No suggestion for {review.unassignableSlots.length} {review.unassignableSlots.length === 1 ? "lesson" : "lessons"}.</p>}
        {review.suggestions.length > 0 ? <>
          <ul>{review.suggestions.map(suggestion => {
            const lesson = snapshot.find(row => row._id === suggestion.slotId);
            const title = lesson ? `${slotTime(lesson)} · ${slotTitle(lesson)}` : "Dated lesson";
            return <WorkspaceQueueRow key={suggestion.slotId} title={title}
              detail={`Proposed substitute: ${suggestion.teacherName}`} status={null} action={<label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" aria-label={`Select cover for ${title}`} checked={selected.includes(suggestion.slotId)} disabled={flow.busy || submitted}
                  onChange={event => setSelected(current => event.target.checked ? [...current, suggestion.slotId] : current.filter(id => id !== suggestion.slotId))} />Select
              </label>} />;
          })}</ul>
          <button type="button" className={workspacePrimaryClass} disabled={flow.busy || !selected.length} onClick={() => {
            setSubmitted(true); void flow.confirm();
          }}>Assign selected cover</button>
        </> : <p className="text-sm text-ui-fg-muted">No cover suggestions to assign.</p>}
      </>}
    </div>
  </WorkspaceDialog>;
}