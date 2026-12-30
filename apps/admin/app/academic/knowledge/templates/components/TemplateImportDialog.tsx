"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { WorkspaceDialog } from "@school/ui";
import { ConvexError } from "convex/values";
import {
  MAX_TEMPLATE_IMPORT_BYTES, MAX_TEMPLATE_IMPORT_FILE_KB, MAX_TEMPLATE_IMPORT_PDF_PAGES,
  templateImportFileFormat, templateImportMessages, templateImportMime,
  type TemplateImportProposal,
} from "@school/convex/functions/academic/instructionTemplateImportContract";
import type { InstructionTemplateStudioScreenProps } from "../types";

function importErrorMessage(error: unknown) {
  if (error instanceof ConvexError && error.data && typeof error.data === "object" && "code" in error.data) {
    const code = error.data.code;
    if (typeof code === "string" && Object.hasOwn(templateImportMessages, code)) {
      return templateImportMessages[code as keyof typeof templateImportMessages];
    }
  }
  return templateImportMessages.generation_failed;
}

export function TemplateImportDialog({ onAnalyze, onProposal, onClose, onScratch }: {
  onAnalyze: InstructionTemplateStudioScreenProps["onImportTemplate"];
  onProposal: (proposal: TemplateImportProposal) => void;
  onClose: () => void;
  onScratch: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [stage, setStage] = useState<"idle" | "preparing" | "reading">("idle");
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const close = () => { active.current = false; onClose(); };
  const busy = stage !== "idle";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!file.name.includes(".") || !templateImportFileFormat(extension, file.type)) {
      setError(templateImportMessages.file_type);
      return;
    }
    if (file.size === 0 || file.size > MAX_TEMPLATE_IMPORT_BYTES) {
      setError(file.size ? templateImportMessages.file_size : templateImportMessages.empty_file);
      return;
    }
    setError(null);
    setStage("preparing");
    try {
      const bytes = await file.arrayBuffer();
      if (!active.current) return;
      setStage("reading");
      const proposal = await onAnalyze({ extension, mime: file.type, bytes });
      if (active.current) onProposal(proposal);
    } catch (error) {
      if (active.current) setError(importErrorMessage(error));
    } finally {
      if (active.current) setStage("idle");
    }
  }

  return (
    <WorkspaceDialog title="Import Existing Format" onClose={close}>
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-ui-fg-muted">
          Choose a Word (.docx) or text-based PDF up to {MAX_TEMPLATE_IMPORT_FILE_KB} KB. PDFs can have up to {MAX_TEMPLATE_IMPORT_PDF_PAGES} pages.
        </p>
        <p className="text-sm text-ui-fg-muted">Use a blank copy without student or staff details. Melo sends the document’s text to its AI provider to suggest a draft.</p>
        <label className="block space-y-2 text-sm font-bold text-ui-fg">
          Template file
          <input type="file" accept={`.docx,.pdf,${templateImportMime.docx},${templateImportMime.pdf}`} disabled={busy}
            onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); }}
            className="block min-h-11 w-full rounded-lg border border-ui-border bg-ui-surface-subtle p-2 text-sm file:mr-2 file:rounded-md file:border-0 file:bg-ui-surface file:px-2 file:py-1 file:text-ui-fg" />
        </label>
        {busy && <p role="status" className="text-sm text-ui-fg">{stage === "preparing" ? "Preparing document…" : "Sending and reading document structure…"}</p>}
        {error && <p role="alert" className="rounded-lg border border-status-error-border bg-status-error-bg p-3 text-sm text-status-error-fg">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={!file || busy} className="min-h-11 rounded-lg bg-ui-accent px-4 text-sm font-bold text-ui-accent-contrast disabled:opacity-50">
            {error ? "Try again" : "Read document"}
          </button>
          <button type="button" className="min-h-11 rounded-lg border border-ui-border px-4 text-sm font-bold text-ui-fg"
            onClick={() => { active.current = false; onScratch(); }}>Start From Scratch</button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
