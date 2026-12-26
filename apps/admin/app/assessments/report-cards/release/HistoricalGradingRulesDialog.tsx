"use client";

import { useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { recovery, RecoveryNote, RecoveryNotice, useRecoveryOperation, type RecoveryScope } from "./historicalRecoveryUi";

type BandDraft = { id: number; gradeLetter: string; remark: string; minScore: string; maxScore: string };
const emptyBand = { gradeLetter: "", remark: "", minScore: "", maxScore: "" };

export function HistoricalGradingRulesDialog({ scope, context, onClose, onSaved }: {
  scope: Omit<RecoveryScope, "classId">; context: string; onClose: () => void; onSaved: () => void;
}) {
  const convex = useConvex();
  const save = useMutation(recovery.recordHistoricalGradingPolicyRecovery);
  const operation = useRecoveryOperation();
  const [bands, setBands] = useState<BandDraft[]>([{ ...emptyBand, id: 0 }]);
  const [nextId, setNextId] = useState(1);
  const [note, setNote] = useState("");
  const [review, setReview] = useState<FunctionReturnType<typeof recovery.previewHistoricalGradingPolicyRecovery> | null>(null);
  const fields = [
    { key: "gradeLetter", label: "Grade", maxLength: 32 }, { key: "remark", label: "Remark", maxLength: 500 },
    { key: "minScore", label: "From (%)", maxLength: undefined }, { key: "maxScore", label: "To (%)", maxLength: undefined },
  ] as const;
  const provenanceNote = note.trim();

  return <WorkspaceDialog title={review ? "Review historical grading rules" : "Record original grading rules"}
    description={context} onClose={onClose} closeDisabled={operation.pending} placement="right" wide scrollBody>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (review || !provenanceNote) return;
      void operation.run(async () => {
        setReview(await convex.query(recovery.previewHistoricalGradingPolicyRecovery, {
          ...scope, provenanceNote, bands: bands.map(({ gradeLetter, remark, minScore, maxScore }) => ({
            gradeLetter, remark, minScore: Number(minScore), maxScore: Number(maxScore),
          })),
        }));
      }, "Could not review the grading rules. Try again.");
    }}>
      {review ? <>
        <ul className="divide-y divide-ui-border rounded-lg border border-ui-border">
          {review.bands.map(band => <li key={band.gradeLetter} className="space-y-1 px-3 py-2 text-sm">
            <strong>{band.gradeLetter} · {band.minScore}–{band.maxScore}%</strong>
            <p className="break-words text-ui-fg-muted">{band.remark}</p>
          </li>)}
        </ul>
        <p className="break-words text-sm"><strong>Source:</strong> {provenanceNote}</p>
        <p className="text-sm text-ui-fg-muted">These bands apply to all historical reports for this school and term. They do not change the school’s current grading rules.</p>
        {review.reviewedDigest && <details className="text-xs text-ui-fg-muted">
          <summary className="cursor-pointer py-2 font-bold">Review reference</summary>
          <code className="break-all">{review.reviewedDigest}</code>
        </details>}
        {review.blockedReason && <RecoveryNotice text={review.blockedReason} error />}
      </> : <>
        <p className="text-sm text-ui-fg-muted">Use the bands from this closed term. They must cover 0 to 100. Today’s grading rules are not used.</p>
        {bands.map((band, index) => <fieldset key={band.id} disabled={operation.pending} className="space-y-2 rounded-lg border border-ui-border p-3">
          <legend className="px-1 text-xs font-bold">Grade band {index + 1}</legend>
          <div className="grid grid-cols-2 gap-2">
            {fields.map(({ key, label, maxLength }) => <label key={key} className="min-w-0 space-y-1 text-xs font-bold">
              <span>{label}</span>
              <input className={workspaceInputClass} type={maxLength ? "text" : "number"} value={band[key]}
                required={key !== "remark"} min={maxLength ? undefined : 0} max={maxLength ? undefined : 100} maxLength={maxLength}
                onChange={event => setBands(rows => rows.map(row => row.id === band.id ? { ...row, [key]: event.target.value } : row))} />
            </label>)}
          </div>
          {bands.length > 1 && <button type="button" className={workspaceControlClass} aria-label={`Remove grade band ${index + 1}`}
            onClick={() => setBands(rows => rows.filter(row => row.id !== band.id))}>Remove band</button>}
        </fieldset>)}
        <button type="button" className={workspaceControlClass} disabled={operation.pending || bands.length >= 100}
          onClick={() => { setBands(rows => [...rows, { ...emptyBand, id: nextId }]); setNextId(nextId + 1); }}>Add grade band</button>
        <RecoveryNote label="Source reference" value={note} onChange={setNote} disabled={operation.pending} />
      </>}
      {operation.error && <RecoveryNotice text={operation.error} error />}
      <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
        {review ? <>
          <button type="button" className={workspaceControlClass} disabled={operation.pending}
            onClick={() => { setReview(null); operation.clearError(); }}>Back to edit</button>
          <button type="button" className={workspacePrimaryClass} disabled={operation.pending || !review.reviewedDigest}
            onClick={() => {
              if (!review.reviewedDigest) return;
              const args = operation.writeArgs(review.reviewedDigest);
              void operation.run(async () => {
                await save({ ...scope, provenanceNote, bands: review.bands, ...args });
                onSaved();
              }, "Could not confirm the grading rules were saved. Try again or review the term records.");
            }}>{operation.pending ? "Saving…" : "Save grading rules"}</button>
        </> : <button type="submit" className={workspacePrimaryClass} disabled={operation.pending || !provenanceNote}>
          {operation.pending ? "Checking…" : "Review grading rules"}
        </button>}
      </div>
    </form>
  </WorkspaceDialog>;
}
