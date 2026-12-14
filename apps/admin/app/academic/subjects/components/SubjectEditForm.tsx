"use client";

import { useEffect, useState } from "react";
import { Save, Archive, X, Info } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { humanNameFinal } from "@/human-name";
import type { SubjectRecord } from "@/types";

interface SubjectEditFormProps {
  subject: SubjectRecord;
  onUpdate: (id: string, name: string, code: string) => Promise<void>;
  onArchive: (id: string) => void | Promise<void>;
  onClose: () => void;
  isSaving: boolean;
  variant?: "default" | "sheet";
}

export function SubjectEditForm({
  subject,
  onUpdate,
  onArchive,
  onClose,
  isSaving,
  variant = "default",
}: SubjectEditFormProps) {
  const [editName, setEditName] = useState(subject.name);
  const [editCode, setEditCode] = useState(subject.code);

  useEffect(() => {
    setEditName(subject.name);
    setEditCode(subject.code);
  }, [subject]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim() || !editCode.trim()) return;
    await onUpdate(subject._id, editName, editCode);
  };

  const formContent = (
    <div className="space-y-4">
      {variant === "default" && (
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <h4 className="text-[10px] font-bold text-ui-fg uppercase tracking-[0.2em] font-[family-name:var(--melo-font-ui)]">Edit Subject</h4>
            <p className="text-[11px] font-medium text-ui-fg-muted">Modify subject details or archive the record.</p>
          </div>
          <button 
            onClick={onClose}
            className="rounded-full p-1.5 hover:bg-ui-surface-subtle transition-colors"
          >
            <X className="h-3.5 w-3.5 text-ui-fg-muted" />
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <FormField label="Subject Name" id="subject-name">
          <input
            id="subject-name"
            type="text"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onBlur={(e) => setEditName(humanNameFinal(e.target.value))}
            placeholder="Mathematics"
            className="h-11 w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 text-sm font-bold text-ui-fg outline-none transition-all focus:bg-ui-surface focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10"
          />
        </FormField>

        <FormField label="Subject Code">
          <input
            type="text"
            required
            value={editCode}
            onChange={(e) => setEditCode(e.target.value.toUpperCase())}
            placeholder="MAT"
            className="h-11 w-full rounded-xl border border-ui-border bg-ui-surface-subtle px-3.5 text-sm font-bold uppercase text-ui-fg outline-none transition-all focus:bg-ui-surface focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10"
          />
        </FormField>

        <button
          type="submit"
          disabled={isSaving || !editName.trim() || !editCode.trim()}
          className="mt-2 w-full flex h-11 items-center justify-center gap-2 rounded-lg bg-ui-accent text-[11px] font-bold uppercase tracking-widest text-ui-accent-contrast transition-all hover:bg-ui-accent disabled:opacity-50 active:scale-[0.98]"
        >
          <Save className="h-3.5 w-3.5" />
          {isSaving ? "Saving..." : "Save Changes"}
        </button>
      </form>

      <div className="pt-2 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => onArchive(subject._id)}
          disabled={isSaving}
          className="flex h-11 items-center justify-center gap-2 rounded-lg border border-status-error-border bg-ui-surface text-[11px] font-bold uppercase tracking-widest text-status-error-fg transition-all hover:bg-status-error-bg disabled:opacity-50"
        >
          <Archive className="h-3.5 w-3.5" />
          Archive Subject
        </button>
        
        <div className="flex items-start gap-2 p-2.5 rounded-md bg-ui-surface-subtle border border-ui-border">
           <Info className="h-3 w-3 text-ui-fg-muted shrink-0 mt-0.5" />
           <p className="text-[10px] font-medium text-ui-fg-muted leading-relaxed">
             Archived subjects are hidden from active enrollment.
           </p>
        </div>
      </div>
    </div>
  );

  if (variant === "sheet") {
    return formContent;
  }

  return (
    <AdminSurface intensity="high" rounded="lg" className="p-4 shadow-xl border-ui-accent-fg">
      {formContent}
    </AdminSurface>
  );
}

function FormField({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
        {label}
      </label>
      {children}
    </div>
  );
}
