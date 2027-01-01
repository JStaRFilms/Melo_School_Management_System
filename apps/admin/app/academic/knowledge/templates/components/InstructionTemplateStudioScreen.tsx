"use client";

import { BookOpenText, Layers3, ShieldCheck, Sparkles, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@school/ui";
import { StatGroup } from "@/components/ui/StatGroup";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useDirtyForm } from "@school/shared/drafts";
import type { InstructionTemplateDraft, InstructionTemplateListItem, InstructionTemplateOutputType, InstructionTemplateScope, InstructionTemplateSectionDraft, InstructionTemplateStudioScreenProps } from "../types";
import { INSTRUCTION_TEMPLATE_PRESETS, createDraftFromPreset, type InstructionTemplatePreset } from "../presets";
import { createEmptyInstructionTemplateDraft, createInstructionTemplateDraft, createInstructionTemplateDraftFromImport, createInstructionTemplateSectionDraftFromLabel, getInstructionTemplateApplicabilitySummary, getInstructionTemplateResolutionPathLabel, getInstructionTemplateScopeLabel, moveTemplateItem, serializeInstructionTemplateDraft, validateInstructionTemplateDraft } from "../utils";
import { TemplateListPanel } from "./TemplateListPanel";
import { TemplateEditor } from "./TemplateEditor";
import { TemplateMonitor } from "./TemplateMonitor";
import { TemplateActionBar } from "./TemplateActionBar";
import { TemplateGallery } from "./TemplateGallery";
import { TemplateImportDialog } from "./TemplateImportDialog";

type View = "welcome" | "gallery" | "editor";

export function InstructionTemplateStudioScreen({ subjects, levelOptions, templates, summary, outputType, searchQuery, onOutputTypeChange, onSearchQueryChange, onSaveTemplate, onImportTemplate }: InstructionTemplateStudioScreenProps) {
  const [selectedTemplate, setSelectedTemplate] = useState<InstructionTemplateListItem | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<InstructionTemplateDraft | null>(null);
  const [draft, setDraft] = useState<InstructionTemplateDraft>(() => createEmptyInstructionTemplateDraft(outputType));
  const [view, setView] = useState<View>("welcome");
  const [galleryReturnView, setGalleryReturnView] = useState<"welcome" | "editor">("welcome");
  const [mobileWelcomeDismissed, setMobileWelcomeDismissed] = useState(false);
  const [editorMode, setEditorMode] = useState<"designer" | "monitor">("designer");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [recommendedQueue, setRecommendedQueue] = useState<InstructionTemplatePreset[]>([]);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importReview, setImportReview] = useState<{ warnings: string[]; unmappedNotes: string[] } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const baseline = savedSnapshot ?? (selectedTemplate ? createInstructionTemplateDraft(selectedTemplate) : createEmptyInstructionTemplateDraft(outputType));
  const dirty = (draft.templateId === null && (view === "editor" || (view === "gallery" && galleryReturnView === "editor"))) || serializeInstructionTemplateDraft(draft) !== serializeInstructionTemplateDraft(baseline);
  const validationIssue = validateInstructionTemplateDraft(draft, templates);
  const hiddenSelection = Boolean((selectedTemplate?._id ?? savedSnapshot?.templateId) &&
    !templates.some((item) => item._id === (selectedTemplate?._id ?? savedSnapshot?.templateId)));

  // Query updates may refresh a saved row, but filtering must never detach the editor.
  useEffect(() => {
    const id = selectedTemplate?._id ?? draft.templateId;
    if (!id) return;
    const latest = templates.find((item) => item._id === id);
    if (!latest) return;
    if (!selectedTemplate) {
      setSavedSnapshot(null);
      setSelectedTemplate(latest);
      if (!dirty) setDraft(createInstructionTemplateDraft(latest));
    } else if (latest.updatedAt !== selectedTemplate.updatedAt) {
      setSelectedTemplate(latest);
      if (!dirty) setDraft(createInstructionTemplateDraft(latest));
      setSavedSnapshot(null);
    }
  }, [templates, selectedTemplate, draft.templateId, dirty]);

  useEffect(() => {
    if (view === "welcome" && summary.total === 0 && !searchQuery && !mobileWelcomeDismissed) setMobileOpen(true);
  }, [view, summary.total, searchQuery, mobileWelcomeDismissed]);

  useEffect(() => {
    if (view === "welcome" && window.innerWidth >= 1024 && summary.total > 0 && !searchQuery && !selectedTemplate && !draft.templateId && !dirty) {
      const first = templates[0];
      if (first) { setSelectedTemplate(first); setDraft(createInstructionTemplateDraft(first)); setView("editor"); }
    }
  }, [view, summary.total, searchQuery, selectedTemplate, draft.templateId, dirty, templates]);

  useEffect(() => {
    if (!importReview || view !== "editor") return;
    // The Studio mounts separate desktop and mobile workspaces; focus the one on screen.
    const headings = workspaceRef.current?.querySelectorAll<HTMLElement>("[data-import-review]");
    Array.from(headings ?? []).find((heading) => heading.getClientRects().length > 0)?.focus();
  }, [importReview, view]);

  useDirtyForm({
    name: "Instruction template",
    isDirty: dirty,
    discard: () => { setImportReview(null); setSelectedTemplate(null); setSavedSnapshot(null); setRecommendedQueue([]); setDraft(createEmptyInstructionTemplateDraft(outputType)); setView("welcome"); setMobileOpen(false); setMobileWelcomeDismissed(true); },
  });

  const transition = useCallback((action: () => void) => {
    if (saving) return;
    const apply = () => { setImportReview(null); action(); };
    if (dirty) {
      triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPending(() => apply);
    } else apply();
  }, [dirty, saving]);
  const confirm = () => { const action = pending; setPending(null); action?.(); triggerRef.current?.focus(); };
  const cancel = () => { setPending(null); triggerRef.current?.focus(); };

  const browseGallery = () => {
    setGalleryReturnView(view === "editor" ? "editor" : "welcome");
    setView("gallery");
    setMobileOpen(true);
  };
  const closeMobile = () => transition(() => {
    setSelectedTemplate(null); setSavedSnapshot(null); setRecommendedQueue([]);
    setDraft(createEmptyInstructionTemplateDraft(outputType));
    setView("welcome"); setMobileOpen(false); setMobileWelcomeDismissed(true);
  });
  const select = (item: InstructionTemplateListItem) => transition(() => {
    setRecommendedQueue([]); setSavedSnapshot(null); setSelectedTemplate(item); setDraft(createInstructionTemplateDraft(item)); setView("editor"); setMobileOpen(true);
  });
  const scratch = () => transition(() => {
    setRecommendedQueue([]); setSelectedTemplate(null); setSavedSnapshot(null); setDraft(createEmptyInstructionTemplateDraft(outputType)); setView("editor"); setEditorMode("designer"); setMobileOpen(true);
  });
  const openImport = () => { if (!saving) setImportOpen(true); };
  const applyImport = (proposal: Awaited<ReturnType<InstructionTemplateStudioScreenProps["onImportTemplate"]>>) => {
    setImportOpen(false);
    transition(() => {
      const { draft, warnings, unmappedNotes } = createInstructionTemplateDraftFromImport(proposal, subjects, levelOptions);
      setRecommendedQueue([]); setSelectedTemplate(null); setSavedSnapshot(null); setDraft(draft);
      setImportReview({ warnings, unmappedNotes });
      onOutputTypeChange(draft.outputType); setView("editor"); setEditorMode("designer"); setMobileOpen(true);
    });
  };
  const usePreset = (preset: InstructionTemplatePreset) => transition(() => {
    setRecommendedQueue([]); setSelectedTemplate(null); setSavedSnapshot(null); setDraft(createDraftFromPreset(preset)); onOutputTypeChange(preset.outputType);
    setView("editor"); setEditorMode("designer"); setMobileOpen(true);
  });
  const duplicate = (item: InstructionTemplateListItem) => transition(() => {
    const copy = createInstructionTemplateDraft(item);
    setSelectedTemplate(null); setSavedSnapshot(null);
    setRecommendedQueue([]);
    setDraft({ ...copy, templateId: null, title: `Copy of ${item.title}`, isActive: false, sourcePresetId: null, sourcePresetVersion: null,
      sections: copy.sections.map((section) => ({ ...section, id: null })) });
    setView("editor"); setEditorMode("designer"); setMobileOpen(true);
  });
  const switchType = (next: InstructionTemplateOutputType) => {
    if (next === outputType) return;
    transition(() => { setRecommendedQueue([]); onOutputTypeChange(next); setSelectedTemplate(null); setSavedSnapshot(null); setDraft(createEmptyInstructionTemplateDraft(next)); setView("welcome"); setMobileOpen(false); setMobileWelcomeDismissed(false); });
  };
  const startRecommended = () => transition(() => {
    const [first, ...rest] = INSTRUCTION_TEMPLATE_PRESETS;
    setRecommendedQueue(rest); setSelectedTemplate(null); setSavedSnapshot(null); setDraft(createDraftFromPreset(first));
    onOutputTypeChange(first.outputType); setView("editor"); setEditorMode("designer"); setMobileOpen(true);
  });
  const handleSave = async () => {
    if (validationIssue) throw new Error(validationIssue);
    setSaving(true);
    try {
      const id = await onSaveTemplate(draft);
      setImportReview(null);
      if (recommendedQueue.length > 0) {
        const [next, ...rest] = recommendedQueue;
        setRecommendedQueue(rest); setSelectedTemplate(null); setDraft(createDraftFromPreset(next));
        onOutputTypeChange(next.outputType); setView("editor");
      } else {
        setSavedSnapshot({ ...draft, templateId: id });
        setDraft((current) => ({ ...current, templateId: id }));
        setView("editor");
        // The saved row arrives reactively, independent of the current search filter.
      }
    } finally { setSaving(false); }
  };
  const update = (patch: Partial<InstructionTemplateDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const updateSection = (index: number, patch: Partial<InstructionTemplateSectionDraft>) => setDraft((current) => ({ ...current, sections: current.sections.map((section, i) => i === index ? { ...section, ...patch } : section) }));
  const scopeChange = (scope: InstructionTemplateScope) => setDraft((current) => {
    const base = { ...current, templateScope: scope, isSchoolDefault: false };
    if (scope === "school_default") return { ...base, subjectId: null, level: "", isSchoolDefault: true };
    if (scope === "subject_only") return { ...base, subjectId: current.subjectId ?? subjects[0]?._id ?? null, level: "" };
    if (scope === "level_only") return { ...base, subjectId: null };
    return { ...base, subjectId: current.subjectId ?? subjects[0]?._id ?? null };
  });
  const editorProps = {
    draft, subjects, levelOptions, subjectLabel: subjects.find((item) => item._id === draft.subjectId)?.name ?? "No Subject",
    scopeSummary: getInstructionTemplateApplicabilitySummary(draft, subjects),
    onChange: update, onScopeChange: scopeChange, onSectionChange: updateSection,
    onOutputTypeChange: importReview ? (next: InstructionTemplateOutputType) => {
      update({ outputType: next });
      onOutputTypeChange(next);
    } : undefined,
    onAddSection: () => setDraft((current) => ({ ...current, sections: [...current.sections, createInstructionTemplateSectionDraftFromLabel(`New section ${current.sections.length + 1}`)] })),
    onRemoveSection: (index: number) => setDraft((current) => ({ ...current, sections: current.sections.filter((_, i) => i !== index) })),
    onMoveSection: (index: number, direction: -1 | 1) => setDraft((current) => ({ ...current, sections: moveTemplateItem(current.sections, index, direction) })),
    onToggleSectionRequired: (index: number, required: boolean) => updateSection(index, { required, minimumWordCount: required && !draft.sections[index].minimumWordCount ? "80" : draft.sections[index].minimumWordCount }),
  };
  const workspace = <div className="mx-auto max-w-[1150px] space-y-6 pb-32">
    <PageHeader tone="first-bell" className="[&_h1]:font-[family-name:var(--melo-font-ui)] lg:flex-wrap" eyebrow="Academics / Instruction templates" title={selectedTemplate?.title || "Instruction templates"} description="Choose the sections teachers see in lesson plan and notes drafts." actions={<StatGroup variant="wrap" stats={[
      { label: "Total", value: summary.total, icon: <BookOpenText className="h-3 w-3" /> },
      { label: "Active", value: summary.active, icon: <ShieldCheck className="h-3 w-3" /> },
      { label: "Default", value: summary.defaultCount, icon: <Layers3 className="h-3 w-3" /> },
      { label: "Inactive", value: summary.inactive, icon: <Sparkles className="h-3 w-3" /> },
    ]} />} />
    {view === "welcome" ? <section className="rounded-2xl border border-ui-border bg-ui-surface p-7">
      <p className="text-xs font-bold uppercase tracking-widest text-ui-fg-muted">Recommended setup</p>
      <h2 className="mt-2 text-2xl font-bold">{summary.total === 0 && !searchQuery ? `Set up your first ${outputType.replaceAll("_", " ")}` : "Start with a template"}</h2>
      <p className="mt-2 text-sm text-ui-fg-muted">Use a Melo template, build your own, or import a format your school already uses.</p>
      <div className="mt-5 flex flex-wrap gap-2"><button type="button" onClick={browseGallery} className="rounded-lg bg-ui-accent px-4 py-3 text-sm font-bold text-ui-accent-contrast">Use Melo Template</button>
      <button type="button" onClick={startRecommended} className="rounded-lg border border-ui-border px-4 py-3 text-sm font-bold">Set up Melo defaults</button>
      <button type="button" onClick={scratch} className="rounded-lg border border-ui-border px-4 py-3 text-sm font-bold">Start From Scratch</button>
      <button type="button" onClick={openImport} className="rounded-lg border border-ui-border px-4 py-3 text-sm font-bold">Import Existing Format</button></div>
      {recommendedQueue.length > 0 && <p className="mt-3 text-xs text-ui-fg-muted">Review and save each default separately before activating it.</p>}
      {summary.total === 0 && !searchQuery && <div className="mt-8 border-t border-ui-border pt-6"><TemplateGallery outputType={outputType} onUse={usePreset} onScratch={scratch} onBack={() => setView("welcome")} /></div>}
    </section> : view === "gallery" ? <TemplateGallery outputType={outputType} onUse={usePreset} onScratch={scratch} onBack={() => setView(galleryReturnView)} backLabel={galleryReturnView === "editor" ? "Return to editor" : "Back to saved"} /> : <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-border pb-4">
        <div><p className="text-xs font-bold uppercase tracking-widest text-ui-fg-muted">Workspace</p><p className="text-sm font-bold">{selectedTemplate ? getInstructionTemplateScopeLabel(selectedTemplate) : draft.templateId ? draft.title : "New Template Config"}</p></div>
        <div className="flex gap-2"><button type="button" onClick={() => setEditorMode("designer")} aria-pressed={editorMode === "designer"} className="rounded-lg border border-ui-border px-4 py-2 text-xs font-bold">Designer</button><button type="button" onClick={() => setEditorMode("monitor")} aria-pressed={editorMode === "monitor"} className="rounded-lg border border-ui-border px-4 py-2 text-xs font-bold">Monitor</button></div>
      </div>
      {hiddenSelection && <p className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-xs text-status-warning-fg">Editing {selectedTemplate?.title ?? draft.title}, hidden by the current search. <button type="button" onClick={() => onSearchQueryChange("")} className="font-bold underline">Clear search</button></p>}
      {!selectedTemplate && draft.sourcePresetId && <p className="rounded-lg border border-ui-border bg-ui-surface p-3 text-xs text-ui-fg-muted">Based on a Melo starter. Review the scope, sections, rules and inactive status before saving. {recommendedQueue.length > 0 ? `${recommendedQueue.length} more defaults to review.` : ""}</p>}
      {!selectedTemplate && !draft.sourcePresetId && draft.title.startsWith("Copy of ") && <p className="rounded-lg border border-ui-border bg-ui-surface p-3 text-xs">Copy of a school template. The original will remain unchanged.</p>}
      {importReview && <section className="space-y-2 rounded-lg border border-ui-border bg-ui-surface p-4 text-sm text-ui-fg">
        <h2 data-import-review tabIndex={-1} className="font-bold">Review imported draft</h2>
        <p>AI suggested this draft. Nothing has been saved yet. Review the sections below and save when ready.</p>
        {importReview.warnings.length > 0 && <ul aria-label="What to check" className="list-disc space-y-1 break-words pl-5 text-ui-fg-muted">
          {importReview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>}
        {importReview.unmappedNotes.length > 0 && <div className="text-ui-fg-muted"><p className="font-semibold">Not included in the draft</p>
          <ul className="list-disc space-y-1 break-words pl-5">{importReview.unmappedNotes.map((note) => <li key={note}>{note}</li>)}</ul>
        </div>}
      </section>}
      {editorMode === "designer" ? <TemplateEditor {...editorProps} /> : <TemplateMonitor draft={draft} templates={templates} subjectLabel={editorProps.subjectLabel} scopeSummary={editorProps.scopeSummary} currentTemplateLabel={selectedTemplate?.title ?? "New template"} previewPathLabel={selectedTemplate ? getInstructionTemplateResolutionPathLabel(selectedTemplate) : editorProps.scopeSummary} validationIssue={validationIssue} />}
    </>}
  </div>;
  const actionBar = view === "editor" && <TemplateActionBar dirty={dirty} validationIssue={validationIssue} saveLabel={importReview ? "Save template" : "Commit Changes"} successLabel="Template saved" onSave={handleSave} onDiscard={() => transition(() => {
    setRecommendedQueue([]);
    if (savedSnapshot) {
      setDraft(savedSnapshot);
      return;
    }
    if (selectedTemplate) {
      setDraft(createInstructionTemplateDraft(selectedTemplate));
      return;
    }
    setDraft(createEmptyInstructionTemplateDraft(outputType));
    setView("welcome");
    setMobileOpen(false);
    setMobileWelcomeDismissed(true);
  })} />;
  return <div ref={workspaceRef} className="flex min-h-0 flex-col bg-ui-surface-subtle lg:h-full lg:overflow-hidden">
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row"><aside className="w-full shrink-0 border-r border-ui-border bg-ui-surface lg:w-[400px] lg:overflow-y-auto"><TemplateListPanel templates={templates} summary={summary} outputType={outputType} searchQuery={searchQuery} selectedTemplateId={selectedTemplate?._id ?? null} onCreateTemplate={scratch} onOutputTypeChange={switchType} onSearchQueryChange={onSearchQueryChange} onSelectTemplate={(id) => { const item = templates.find((entry) => entry._id === id); if (item) select(item); }} onDuplicateTemplate={duplicate} onBrowseTemplates={browseGallery} onImportTemplate={openImport} /></aside>
      <main className="hidden min-w-0 flex-1 overflow-y-auto p-8 lg:block">{workspace}</main></div>
    {mobileOpen && <div className="fixed inset-0 z-[100] flex flex-col bg-ui-surface-subtle lg:hidden"><header className="flex h-14 shrink-0 items-center border-b border-ui-border bg-ui-surface px-4"><button type="button" onClick={() => view === "gallery" && galleryReturnView === "editor" ? setView("editor") : closeMobile()} className="flex items-center gap-2 text-xs font-bold"><RotateCcw className="h-4 w-4" />Back</button></header><main className="min-h-0 flex-1 overflow-y-auto p-4">{workspace}</main>{actionBar}</div>}
    <div className="hidden lg:block">{actionBar}</div>
    {importOpen && <TemplateImportDialog onAnalyze={onImportTemplate} onProposal={applyImport} onClose={() => setImportOpen(false)}
      onScratch={() => { setImportOpen(false); scratch(); }} />}
    <ConfirmDialog open={pending !== null} title="Discard unsaved changes?" description={`Your changes to ${draft.title || "this template"} have not been saved. Discard them and continue?`} cancelLabel="Keep editing" confirmLabel="Discard and continue" onConfirm={confirm} onCancel={cancel} />
  </div>;
}
