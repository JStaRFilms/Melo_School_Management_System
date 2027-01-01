"use client";

import { humanNameFinal } from "@/human-name";
import type { SubjectRecord } from "@/types";
import { workspaceDangerTextClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useEffect, useState, type FormEvent } from "react";

interface SubjectEditFormProps {
  subject: SubjectRecord;
  onUpdate: (name: string, code: string) => Promise<void>;
  onArchive: () => void;
  isSaving: boolean;
}

export function SubjectEditForm({ subject, onUpdate, onArchive, isSaving }: SubjectEditFormProps) {
  const [name, setName] = useState(subject.name);
  const [code, setCode] = useState(subject.code);

  useEffect(() => {
    setName(subject.name);
    setCode(subject.code);
  }, [subject.name, subject.code]);

  const canSave = !isSaving && !!name.trim() && !!code.trim() &&
    (name.trim() !== subject.name || code.trim() !== subject.code);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSave) await onUpdate(name.trim(), code.trim());
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3">
      <label className="grid gap-1 text-xs font-bold">
        Subject name
        <input
          required
          disabled={isSaving}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={(event) => setName(humanNameFinal(event.target.value))}
          className={workspaceInputClass}
        />
      </label>
      <label className="grid gap-1 text-xs font-bold">
        Subject code
        <input
          required
          disabled={isSaving}
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          className={workspaceInputClass}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="submit" disabled={!canSave} className={workspacePrimaryClass}>
          {isSaving ? "Saving…" : "Save changes"}
        </button>
        <button type="button" disabled={isSaving} className={workspaceDangerTextClass} onClick={onArchive}>
          Archive subject
        </button>
      </div>
    </form>
  );
}
