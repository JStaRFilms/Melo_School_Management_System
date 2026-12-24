"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { getUserFacingErrorMessage } from "@school/shared";
import { WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { ExtrasBundleValueInput, ExtrasEntry, ExtrasField } from "./types";

type DraftValue = {
  textValue: string;
  numberValue: string;
  booleanValue: "" | "true" | "false";
  scaleOptionId: string;
};

export function ExtrasWorkspace({
  entry,
  isLoading,
  hasSelection,
  onSave,
  reportCardLink,
  onDirtyChange,
}: {
  entry?: ExtrasEntry;
  isLoading: boolean;
  hasSelection: boolean;
  onSave: (bundleValues: ExtrasBundleValueInput[]) => Promise<void>;
  reportCardLink?: ReactNode;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<Record<string, Record<string, DraftValue>>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setDraft(buildDraft(entry));
    setDirty(false);
  }, [entry]);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const bundles = useMemo(() => entry?.bundles ?? [], [entry]);
  const hasEditableFields = useMemo(
    () =>
      bundles.some((bundle) =>
        bundle.sections.some((section) =>
          section.fields.some((field) => field.canEdit)
        )
      ),
    [bundles]
  );

  const savePayload = useMemo(
    () =>
      bundles.map((bundle) => ({
        bundleId: bundle._id,
        values: bundle.sections.flatMap((section) =>
          section.fields.map((field) => ({
            fieldId: field.id,
            textValue:
              field.type === "text" ? draft[bundle._id]?.[field.id]?.textValue || null : null,
            numberValue:
              field.type === "number"
                ? parseNumber(draft[bundle._id]?.[field.id]?.numberValue ?? "")
                : null,
            booleanValue:
              field.type === "boolean"
                ? parseBoolean(draft[bundle._id]?.[field.id]?.booleanValue ?? "")
                : null,
            scaleOptionId:
              field.type === "scale" ? draft[bundle._id]?.[field.id]?.scaleOptionId || null : null,
          }))
        ),
      })),
    [bundles, draft]
  );

  const handleSave = async () => {
    if (!dirty || !hasEditableFields || isSaving) return;
    setIsSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await onSave(savePayload);
      setDirty(false);
      setSuccess("Report fields saved.");
    } catch (saveError) {
      setError(getUserFacingErrorMessage(saveError, "Unable to save report fields."));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <p role="status" className="text-sm text-ui-fg-muted">Loading report fields…</p>;
  if (!hasSelection) return <p className="text-sm text-ui-fg-muted">Choose a session, term, class, and student to open their report fields.</p>;
  if (!bundles.length) return <p className="text-sm text-ui-fg-muted">No report fields are set up for this class. Assign a bundle in Report Add-ons setup first.</p>;

  return (
    <form className="min-w-0 space-y-3 rounded-xl border border-ui-border bg-ui-surface p-3.5 sm:p-5"
      onSubmit={(event) => { event.preventDefault(); void handleSave(); }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ui-fg-muted">Saving these fields does not certify or publish a report.</p>
        {reportCardLink}
      </div>
      {bundles.map((bundle) => (
        <WorkspacePanel key={bundle._id} title={bundle.name} description={bundle.description ?? undefined}>
          <div className="space-y-4 p-3.5 sm:p-5">
            {bundle.sections.map((section) => (
              <fieldset key={section.id} className="grid min-w-0 gap-3 sm:grid-cols-2">
                <legend className="mb-2 text-sm font-bold text-ui-fg">{section.label}</legend>
                {section.fields.map((field) => (
                  <ExtrasInput key={field.id}
                    field={field}
                    draft={draft[bundle._id]?.[field.id]}
                    disabled={isSaving}
                    onChange={(value) => {
                      setDirty(true);
                      setDraft((current) => ({ ...current, [bundle._id]: { ...current[bundle._id], [field.id]: { ...current[bundle._id]?.[field.id], ...value } } }));
                      setError(null);
                      setSuccess(null);
                    }}
                  />
                ))}
              </fieldset>
            ))}
          </div>
        </WorkspacePanel>
      ))}
      <div className="flex flex-col gap-2 border-t border-ui-border pt-3 sm:flex-row sm:items-center sm:justify-between">
        {error ? <p role="alert" className="text-sm text-status-error-fg">{error}</p> :
          <p role="status" className={success ? "text-sm text-status-success-fg" : "text-sm text-ui-fg-muted"}>
            {success ?? (!hasEditableFields ? "These report fields are read-only." : dirty ? "Unsaved changes" : "")}
          </p>}
        {hasEditableFields && <div className="flex flex-wrap gap-2">
          <button type="button" className={workspaceControlClass} disabled={isSaving || !dirty} onClick={() => {
            if (!window.confirm("Discard draft changes?")) return;
            setDraft(buildDraft(entry));
            setDirty(false);
            setError(null);
          }}>Discard changes</button>
          <button type="submit" className={workspacePrimaryClass} disabled={isSaving || !dirty}>
            {isSaving ? "Saving…" : "Save report fields"}
          </button>
        </div>}
      </div>
    </form>
  );
}

function ExtrasInput({ field, draft, disabled, onChange }: { field: ExtrasField; draft?: DraftValue; disabled: boolean; onChange: (value: Partial<DraftValue>) => void }) {
  const id = useId();
  const isToggle = field.canEdit && (field.type === "boolean" || field.type === "scale");
  return (
    <div className={`min-w-0 space-y-1 ${field.type === "text" ? "sm:col-span-2" : ""}`}
      role={isToggle ? "group" : undefined} aria-labelledby={isToggle ? id : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {field.canEdit && !isToggle ? <label className="font-bold" htmlFor={id}>{field.label}</label>
          : <span id={id} className="font-bold">{field.label}</span>}
        {field.printable && <span className="text-ui-fg-muted">Printable</span>}
      </div>
      {!field.canEdit ? <p className="break-words rounded-lg bg-ui-surface-subtle px-2.5 py-2 text-sm text-ui-fg-muted">{field.value.printValue ?? "Not entered"}</p>
        : field.type === "text" ? (
          <textarea id={id} rows={3} value={draft?.textValue ?? ""} disabled={disabled}
            aria-describedby={field.helperText ? `${id}-hint` : undefined}
            onChange={(event) => onChange({ textValue: event.target.value })} className={`${workspaceInputClass} py-2`} />
        ) : field.type === "number" ? (
          <input id={id} type="number" step="any" inputMode="decimal" value={draft?.numberValue ?? ""}
            onChange={(event) => onChange({ numberValue: event.target.value })} disabled={disabled} className={workspaceInputClass} />
        ) : field.type === "boolean" ? (
          <div className="flex flex-wrap gap-2">
            {(["true", "false"] as const).map((value) => {
              const selected = draft?.booleanValue === value;
              return <button key={value} type="button" aria-pressed={selected} disabled={disabled}
                className={selected ? workspacePrimaryClass : workspaceControlClass}
                onClick={() => onChange({ booleanValue: selected ? "" : value })}>
                {value === "true" ? "Yes" : "No"}
              </button>;
            })}
          </div>
        ) : field.scaleOptions.length === 0 ? (
          <p className="text-xs text-ui-fg-muted">No rating scale is set. Choose a scale in Report Add-ons setup.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {field.scaleOptions.map((option) => {
              const selected = draft?.scaleOptionId === option.id;
              return <button key={option.id} type="button" aria-pressed={selected} disabled={disabled}
                className={selected ? workspacePrimaryClass : workspaceControlClass}
                onClick={() => onChange({ scaleOptionId: selected ? "" : option.id })}>
                {option.label}
              </button>;
            })}
          </div>
        )}
      {field.canEdit && field.type === "text" && field.helperText && <p id={`${id}-hint`} className="text-xs text-ui-fg-muted">{field.helperText}</p>}
    </div>
  );
}

function buildDraft(entry?: ExtrasEntry) {
  const nextDraft: Record<string, Record<string, DraftValue>> = {};
  for (const bundle of entry?.bundles ?? []) {
    nextDraft[bundle._id] = {};
    for (const section of bundle.sections) {
      for (const field of section.fields) {
        nextDraft[bundle._id][field.id] = {
          textValue: field.value.textValue ?? "",
          numberValue: field.value.numberValue === null ? "" : String(field.value.numberValue),
          booleanValue: field.value.booleanValue === null ? "" : field.value.booleanValue ? "true" : "false",
          scaleOptionId: field.value.scaleOptionId ?? "",
        };
      }
    }
  }
  return nextDraft;
}

function parseNumber(value: string) {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseBoolean(value: DraftValue["booleanValue"]) {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}
