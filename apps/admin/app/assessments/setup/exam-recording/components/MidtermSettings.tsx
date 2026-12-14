"use client";

import { useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id as ConvexId } from "@school/convex/_generated/dataModel";
import type { Id } from "@/types";
import type { MidtermReportSettings } from "@school/shared/exam-recording";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const settingsApi = api.functions.academic.midtermReportSettings;
const gradingLabel = { raw_ca_only: "Raw CA totals only", scaled_100: "Percentage and grade" };

export function MidtermSettings({ schoolId, termId }: { schoolId: Id<"schools">; termId: Id<"academicTerms"> }) {
  const scope = { schoolId: schoolId as ConvexId<"schools">, termId: termId as ConvexId<"academicTerms"> };
  const current = useQuery(settingsApi.getMidtermReportSettings, scope);
  const convex = useConvex();
  const save = useMutation(settingsApi.saveMidtermReportSettings);
  const [draft, setDraft] = useState<MidtermReportSettings>();
  const [preview, setPreview] = useState<{ input: MidtermReportSettings | null; after: MidtermReportSettings }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const value = draft ?? current?.settings;

  function edit(next: MidtermReportSettings) {
    setDraft(next);
    setPreview(undefined);
    setError("");
    setNotice("");
  }

  async function review(input: MidtermReportSettings | null) {
    setBusy(true);
    setError("");
    setNotice("");
    setPreview(undefined);
    try {
      const { after } = await convex.query(settingsApi.previewMidtermReportSettings, { ...scope, settings: input });
      setPreview({ input, after });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not preview report settings.");
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      await save({ ...scope, settings: preview.input, idempotencyKey: crypto.randomUUID() });
      setDraft(undefined);
      setPreview(undefined);
      setNotice("Midterm report settings saved.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save report settings.");
    } finally { setBusy(false); }
  }

  return <WorkspacePanel title="Midterm / CA report settings" description="Choose what goes on this term’s progress reports. Final exams are not included.">
    <div className="space-y-4 p-4">
      {!current || !value ? <p role="status">Loading report settings…</p> : <>
        <fieldset disabled={busy} className="space-y-3">
          <legend className="mb-1 text-sm font-bold">Include CA scores</legend>
          <div className="flex flex-wrap gap-4">
            {current.activeCaSlots.map(slot => <label key={slot} className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={value.includedCaSlots.includes(slot)} onChange={event => edit({ ...value, includedCaSlots: event.target.checked ? [...value.includedCaSlots, slot] : value.includedCaSlots.filter(item => item !== slot) })} />{slot.toUpperCase()}
            </label>)}
          </div>
          <label className="block space-y-1 text-sm font-semibold">Grading
            <select className={workspaceInputClass} value={value.midtermGradingMode} onChange={event => edit({ ...value, midtermGradingMode: event.target.value === "scaled_100" ? "scaled_100" : "raw_ca_only" })}>
              <option value="raw_ca_only">{gradingLabel.raw_ca_only}</option><option value="scaled_100">{gradingLabel.scaled_100}</option>
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-sm font-semibold">Report title<input className={workspaceInputClass} maxLength={100} value={value.reportTitle} onChange={event => edit({ ...value, reportTitle: event.target.value })} /></label>
            <label className="block space-y-1 text-sm font-semibold">Subtitle (optional)<input className={workspaceInputClass} maxLength={160} value={value.reportSubtitle ?? ""} onChange={event => edit({ ...value, reportSubtitle: event.target.value })} /></label>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspaceControlClass} disabled={busy || !value.includedCaSlots.length || value.includedCaSlots.some(slot => !current.activeCaSlots.includes(slot))} onClick={() => void review(value)}>Preview settings</button>
          <button type="button" className={workspaceControlClass} disabled={busy || !current.isCustomized} onClick={() => void review(null)}>Preview default settings</button>
        </div>
        {preview && <section aria-label="Settings preview" className="space-y-2 border-t border-ui-border pt-3 text-sm">
          <p className="font-bold">{preview.after.reportTitle}</p>
          {preview.after.reportSubtitle && <p>{preview.after.reportSubtitle}</p>}
          <p>{preview.after.includedCaSlots.map(slot => slot.toUpperCase()).join(", ")} · {gradingLabel[preview.after.midtermGradingMode]}</p>
          <button type="button" className={workspacePrimaryClass} disabled={busy} onClick={() => void confirm()}>{preview.input === null ? "Restore defaults" : "Save settings"}</button>
        </section>}
      </>}
      {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
      {notice && <p role="status" className="text-sm text-ui-fg">{notice}</p>}
    </div>
  </WorkspacePanel>;
}
