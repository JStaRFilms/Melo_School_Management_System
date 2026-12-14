"use client";

import { AdminSurface } from "@/components/ui/AdminSurface";
import { humanNameFinal } from "@/human-name";
import { Plus } from "lucide-react";
import { useState } from "react";

interface SubjectCreationFormProps {
  onCreate: (name: string, code: string) => Promise<void>;
  isSubmitting: boolean;
}

export function SubjectCreationForm({ onCreate, isSubmitting }: SubjectCreationFormProps) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;
    
    try {
      await onCreate(name, code);
      setName("");
      setCode("");
    } catch (err) {
      console.error("SubjectCreationForm:onCreate error", err);
    }
  };

  return (
    <AdminSurface intensity="medium" rounded="lg" className="p-4 space-y-4">
      <div className="space-y-0.5">
        <h4 className="text-[10px] font-bold text-ui-fg uppercase tracking-[0.2em] font-[family-name:var(--melo-font-ui)]">Add Subject</h4>
        <p className="text-[11px] font-medium text-ui-fg-muted">Expand the academic catalog with a new subject.</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <FormField label="Subject Name">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => setName(humanNameFinal(e.target.value))}
            placeholder="Mathematics"
            className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10"
          />
        </FormField>

        <FormField label="Subject Code">
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="MAT"
            className="h-10 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm font-bold uppercase text-ui-fg outline-none transition-all focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10"
          />
        </FormField>

        <button
          type="submit"
          disabled={isSubmitting || !name.trim() || !code.trim()}
          className="mt-2 w-full flex h-11 items-center justify-center gap-2 rounded-lg bg-ui-accent text-[11px] font-bold uppercase tracking-widest text-ui-accent-contrast transition-all hover:bg-ui-accent disabled:opacity-50 active:scale-[0.98]"
        >
          <Plus className="h-3.5 w-3.5" />
          {isSubmitting ? "Adding..." : "Add Subject"}
        </button>
      </form>
    </AdminSurface>
  );
}

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
        {label}
      </label>
      {children}
    </div>
  );
}
