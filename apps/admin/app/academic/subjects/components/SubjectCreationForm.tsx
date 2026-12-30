"use client";

import { humanNameFinal } from "@/human-name";
import { WorkspacePanel, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

interface SubjectCreationFormProps {
  onCreate: (name: string, code: string) => Promise<boolean>;
  isSubmitting: boolean;
}

export function SubjectCreationForm({ onCreate, isSubmitting }: SubjectCreationFormProps) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || !name.trim() || !code.trim()) return;
    if (await onCreate(name.trim(), code.trim())) {
      setName("");
      setCode("");
    }
  }

  return (
    <WorkspacePanel compact title="Add subject">
      <form onSubmit={handleSubmit} className="grid gap-3 px-3 pb-3">
        <label className="grid gap-1 text-xs font-bold">
          Subject name
          <input
            required
            disabled={isSubmitting}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={(event) => setName(humanNameFinal(event.target.value))}
            placeholder="Mathematics"
            className={workspaceInputClass}
          />
        </label>
        <label className="grid gap-1 text-xs font-bold">
          Subject code
          <input
            required
            disabled={isSubmitting}
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="MAT"
            className={workspaceInputClass}
          />
        </label>
        <button type="submit" disabled={isSubmitting || !name.trim() || !code.trim()} className={workspacePrimaryClass}>
          <Plus aria-hidden="true" size={16} />
          {isSubmitting ? "Adding…" : "Add subject"}
        </button>
      </form>
    </WorkspacePanel>
  );
}
