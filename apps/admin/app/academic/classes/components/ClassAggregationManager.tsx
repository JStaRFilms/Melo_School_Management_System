"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast } from "@school/shared/toast";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";

const reports = api.functions.academic.subjectAggregations;
type Group = FunctionReturnType<typeof reports.getClassSubjectAggregations>[number];
type Offering = FunctionReturnType<typeof api.functions.academic.academicSetup.getClassSubjects>[number];

export function ClassAggregationManager({ schoolId, classId, offerings, onDirtyChange, onBusyChange }: {
  schoolId: Id<"schools">; classId: Id<"classes">; offerings?: Offering[];
  onDirtyChange: (dirty: boolean) => void; onBusyChange: (busy: boolean) => void;
}) {
  const groups = useQuery(reports.getClassSubjectAggregations, { schoolId, classId });
  const saveGroup = useMutation(reports.saveClassSubjectAggregation);
  const removeGroup = useMutation(reports.removeClassSubjectAggregation);
  const [editing, setEditing] = useState<Group>();
  const [removing, setRemoving] = useState<Group>();
  const [combined, setCombined] = useState<Id<"subjects">>();
  const [strategy, setStrategy] = useState<Group["strategy"]>("fixed_contribution");
  const [components, setComponents] = useState(new Map<Id<"subjects">, string>());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const total = [...components.values()].reduce((sum, value) => sum + Number(value), 0);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  function load(group?: Group) {
    setEditing(group);
    setCombined(group?.umbrellaSubjectId);
    setStrategy(group?.strategy ?? "fixed_contribution");
    setComponents(new Map(group?.components.map(item => [item.componentSubjectId, String(item.contributionMax ?? "")] )));
    setError(undefined);
    setDirty(false);
  }

  async function save() {
    if (!combined || !components.size || (strategy === "fixed_contribution" && total !== 100)) {
      setError("Choose a combined subject and its parts. If you use percentages, they must add up to 100%.");
      return;
    }
    setSaving(true);
    onBusyChange(true);
    setError(undefined);
    try {
      await saveGroup({ schoolId, classId, aggregationId: editing?._id, umbrellaSubjectId: combined, strategy,
        components: [...components].map(([componentSubjectId, value]) => ({ componentSubjectId,
          contributionMax: strategy === "fixed_contribution" ? Number(value) : undefined })) });
      appToast.success("Report subject group saved");
      load();
    } catch {
      setError("Couldn’t save this group. Check the subjects and scoring, then try again.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setSaving(true);
    onBusyChange(true);
    setError(undefined);
    try {
      await removeGroup({ schoolId, aggregationId: removing._id });
      if (editing?._id === removing._id) load();
      setRemoving(undefined);
      appToast.success("Report subject group removed");
    } catch {
      setError("Couldn’t remove this group. Try again.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  if (!offerings || !groups) return <p role="status" className="text-sm text-ui-fg-muted">Loading report subject groups…</p>;

  return <div className="grid gap-3">
    <WorkspacePanel compact title="Existing report groups">
      {groups.length ? <ul className="divide-y divide-ui-border">{groups.map(group => <li key={group._id} className="flex flex-wrap items-center justify-between gap-2 border-t border-ui-border px-3 py-2 text-sm">
        <div><strong>{group.umbrellaSubjectName}</strong><p className="text-xs text-ui-fg-muted">{group.components.map(item => item.componentSubjectName).join(", ")}</p></div>
        <div className="flex gap-2">
          <button type="button" className={workspaceControlClass} disabled={saving || dirty || !!removing} onClick={() => load(group)}>Edit group</button>
          <button type="button" className={workspaceControlClass} disabled={saving || dirty || !!removing} onClick={() => { setError(undefined); setRemoving(group); }}>Remove group</button>
        </div>
      </li>)}</ul> : <p className="px-3 pb-3 text-sm text-ui-fg-muted">No report subject groups yet.</p>}
    </WorkspacePanel>
    {removing ? <WorkspacePanel compact title={`Remove ${removing.umbrellaSubjectName}?`} description="These subjects will be treated separately in future assessments.">
      <div className="flex gap-2 px-3 py-2">
        <button type="button" className={workspaceControlClass} disabled={saving} onClick={() => { setRemoving(undefined); setError(undefined); }}>Cancel</button>
        <button type="button" className={`${workspaceControlClass} text-status-error-fg`} disabled={saving} onClick={() => void remove()}>{saving ? "Removing…" : "Remove group"}</button>
      </div>
    </WorkspacePanel> : <WorkspacePanel compact title={editing ? `Edit ${editing.umbrellaSubjectName}` : "Add a report subject group"}
      description="Combine marks from subjects already offered to this class.">
      {offerings.length ? <fieldset disabled={saving} className="grid gap-3 px-3 py-2 text-xs font-bold">
        <label className="grid gap-1">Combined subject
          <select className={workspaceInputClass} value={combined ?? ""} onChange={event => {
            const subject = offerings.find(item => item.subjectId === event.target.value);
            setCombined(subject?.subjectId);
            if (subject) setComponents(current => { const next = new Map(current); next.delete(subject.subjectId); return next; });
            setDirty(true);
          }}>
            <option value="">Choose a subject</option>
            {offerings.map(item => <option key={item._id} value={item.subjectId}>{item.subjectName}</option>)}
          </select>
        </label>
        <label className="grid gap-1">How marks are combined
          <select className={workspaceInputClass} value={strategy} onChange={event => {
            setStrategy(event.target.value === "raw_combined_normalized" ? "raw_combined_normalized" : "fixed_contribution");
            setDirty(true);
          }}>
            <option value="fixed_contribution">Use a percentage for each subject</option>
            <option value="raw_combined_normalized">Add marks, then convert the total</option>
          </select>
        </label>
        <fieldset className="divide-y divide-ui-border">
          <legend>Subjects to combine {strategy === "fixed_contribution" && `(${total}% of 100%)`}</legend>
          {offerings.filter(item => item.subjectId !== combined).map(item => <div key={item._id} className="flex items-center justify-between gap-2">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={components.has(item.subjectId)} className="size-4 accent-ui-accent-fg" onChange={event => {
                const next = new Map(components);
                if (event.target.checked) next.set(item.subjectId, ""); else next.delete(item.subjectId);
                setComponents(next);
                setDirty(true);
              }} />{item.subjectName}
            </label>
            {strategy === "fixed_contribution" && components.has(item.subjectId) && <input type="number" min="1" max="100"
              aria-label={`${item.subjectName} percentage`} className={`${workspaceInputClass} max-w-24`} value={components.get(item.subjectId) ?? ""}
              onChange={event => { setComponents(new Map(components).set(item.subjectId, event.target.value)); setDirty(true); }} />}
          </div>)}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={workspacePrimaryClass} onClick={() => void save()}>{saving ? "Saving…" : "Save group"}</button>
          {(editing || dirty) && <button type="button" className={workspaceControlClass} onClick={() => load()}>Reset group form</button>}
        </div>
      </fieldset> : <p className="px-3 py-2 text-sm text-ui-fg-muted">Add subjects to this class before creating a report group.</p>}
    </WorkspacePanel>}
    {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
  </div>;
}
