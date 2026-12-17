"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Trash2 } from "lucide-react";
import { workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import type { LevelOption, MaterialDraft, TeacherKnowledgeTopic, TeacherLibraryMaterial } from "../types";

interface MaterialEditFormProps {
  material: TeacherLibraryMaterial;
  onSave: (draft: MaterialDraft) => Promise<string | null>;
  onPublish: (id: string) => Promise<void>;
  onArchive: (id: string) => Promise<void>;
  onBack?: () => void;
  onCancel: () => void;
  isSaving: boolean;
  topicCandidates: TeacherKnowledgeTopic[] | undefined;
  levelOptions: LevelOption[];
}

const labelClass = "block text-sm font-semibold text-ui-fg";

export function MaterialEditForm({
  material,
  onSave,
  onArchive,
  onBack,
  onCancel,
  isSaving,
  levelOptions,
}: MaterialEditFormProps) {
  const [draft, setDraft] = useState<MaterialDraft>(() => ({
    materialId: material._id,
    title: material.title,
    description: material.description ?? "",
    subjectId: material.subjectId,
    level: material.level,
    topicLabel: material.topicLabel,
    topicId: material.topicId ?? "",
  }));
  const [saveError, setSaveError] = useState<string | null>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const isMobileEdit = Boolean(onBack);

  useLayoutEffect(() => {
    if (isMobileEdit) titleField.current?.focus();
  }, [isMobileEdit]);

  const textUnavailable = material.processingStatus === "failed" || material.processingStatus === "ocr_needed";

  return (
    <form className="space-y-5" onSubmit={async (event) => {
      event.preventDefault();
      if (isSaving) return;
      setSaveError(null);
      const error = await onSave(draft);
      if (error) setSaveError(error);
    }}>
      <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-3">
        <p className="text-sm font-semibold text-ui-fg">{textUnavailable ? "Text reading unavailable" : `File status: ${material.processingStatus.replaceAll("_", " ")}`}</p>
        {material.ingestionErrorMessage && <p className="mt-1 text-sm text-ui-fg-muted">{material.ingestionErrorMessage}</p>}
      </div>

      <fieldset disabled={isSaving} className="min-w-0 space-y-4">
        <div className="space-y-1">
          <label htmlFor={`${fieldId}-title`} className={labelClass}>Material title</label>
          <input ref={titleField} id={`${fieldId}-title`} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={workspaceInputClass} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0 space-y-1">
            <p className={labelClass}>Subject</p>
            <p className="flex min-h-11 items-center break-words rounded-lg border border-ui-border bg-ui-surface-subtle px-2.5 text-sm text-ui-fg-muted">{material.subjectName}</p>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${fieldId}-level`} className={labelClass}>Grade level</label>
            <select id={`${fieldId}-level`} value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })} className={workspaceInputClass}>
              {levelOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${fieldId}-topic`} className={labelClass}>Topic</label>
          <input id={`${fieldId}-topic`} value={draft.topicLabel} onChange={(e) => setDraft({ ...draft, topicLabel: e.target.value })} className={workspaceInputClass} />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${fieldId}-description`} className={labelClass}>Description</label>
          <textarea id={`${fieldId}-description`} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={4} className={`${workspaceInputClass} py-2`} />
        </div>
        <button type="button" className={`${workspaceControlClass} text-status-error-fg`} onClick={() => {
          if (window.confirm(`Archive ${material.title}?`)) void onArchive(material._id);
        }}>
          <Trash2 aria-hidden="true" className="size-4" /> Archive material
        </button>
      </fieldset>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 space-y-2 border-t border-ui-border bg-ui-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {saveError && <p role="alert" className="text-sm text-status-error-fg">{saveError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onBack ?? onCancel} disabled={isSaving} className={workspaceControlClass}>
            {onBack ? <><ArrowLeft aria-hidden="true" className="size-4" /> Back to preview</> : "Cancel"}
          </button>
          <button type="submit" disabled={isSaving} className={workspacePrimaryClass}>
            {isSaving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </form>
  );
}
