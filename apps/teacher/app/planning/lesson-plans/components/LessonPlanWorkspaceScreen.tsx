"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type AnimationEvent } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpenText,
  ChevronRight,
  ExternalLink,
  Heading1,
  Heading2,
  Link2,
  Loader2,
  ListChecks,
  ListOrdered,
  Save,
  Sparkles,
  Table2,
  Trash2,
  History as HistoryIcon,
  Layers,
  CheckCircle2,
  Clock,
  Menu,
  X,
  FileText,
} from "lucide-react";
import { getUserFacingErrorMessage, MobileProgressIndicator } from "@school/shared";
import { workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { DraftHeaderStatus, DraftStatusIndicator, useDirtyForm, type DraftStatus } from "@school/shared/drafts";
import { useDraftConnection } from "@/lib/useDraftConnection";
import { appToast } from "@school/shared/toast";
import { useConvex } from "convex/react";

import type {
  LessonPlanSaveResult,
  LessonPlanWorkspaceData,
  LessonPlanWorkspaceOutputType,
  LessonPlanWorkspaceSource,
  LessonPlanWorkspaceTemplate,
} from "../types";

interface LessonPlanWorkspaceScreenProps {
  schoolId?: string;
  workspace: LessonPlanWorkspaceData;
  onOutputTypeChange: (next: LessonPlanWorkspaceOutputType) => void;
  onRemoveSource: (sourceId: string) => void;
  onOpenLibrary: () => void;
  onSaveDraft: (draft: { title: string; documentState: string; plainText: string; expectedRevisionNumber: number }) => Promise<LessonPlanSaveResult>;
  onGenerateDraft: () => Promise<LessonPlanSaveResult>;
}

const outputTypeOptions: Array<{
  value: LessonPlanWorkspaceOutputType;
  label: string;
}> = [
  {
    value: "lesson_plan",
    label: "Lesson Plan",
  },
  {
    value: "student_note",
    label: "Student Note",
  },
  {
    value: "assignment",
    label: "Assignment",
  },
];

const generationStatusMessages = [
  "Resolving the school template...",
  "Generating the first draft...",
  "Checking template sections...",
  "Repairing section issues if needed...",
  "Saving the validated draft...",
] as const;

const toolbarActions = [
  { id: "heading1", label: "Heading 1", icon: Heading1 },
  { id: "heading2", label: "Heading 2", icon: Heading2 },
  { id: "bullets", label: "Bullets", icon: ListOrdered },
  { id: "checklist", label: "Checklist", icon: ListChecks },
  { id: "link", label: "Link", icon: Link2 },
  { id: "table", label: "Table", icon: Table2 },
] as const;

function draftErrorCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return undefined;
  if ("data" in error) return draftErrorCode(error.data);
  return "code" in error ? error.code : undefined;
}

function formatRelativeTime(timestamp: number | null) {
  if (!timestamp) {
    return "Not saved yet";
  }

  const diff = Date.now() - timestamp;
  if (diff < 60_000) {
    return "Just now";
  }

  if (diff < 3_600_000) {
    const minutes = Math.max(1, Math.round(diff / 60_000));
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }

  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }

  const days = Math.round(diff / 86_400_000);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function markdownToPlainText(markdown: string) {
  return markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*\|\s*/gm, "")
    .replace(/\s*\|\s*$/gm, "")
    .replace(/^\s*[-=]{3,}\s*$/gm, "")
    .replace(/\[(.*?)\]\((.*?)\)/g, "$1")
    .replace(/!\[(.*?)\]\((.*?)\)/g, "$1")
    .replace(/[\*_`]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function insertTextAtSelection(
  element: HTMLTextAreaElement,
  value: string,
  insertText: string,
  selectInserted = false
) {
  const start = element.selectionStart ?? value.length;
  const end = element.selectionEnd ?? value.length;
  const next = `${value.slice(0, start)}${insertText}${value.slice(end)}`;
  const cursor = start + insertText.length;

  return {
    next,
    cursorStart: selectInserted ? start : cursor,
    cursorEnd: selectInserted ? start + insertText.length : cursor,
  };
}

function prefixSelectionLines(value: string, selectionStart: number, selectionEnd: number, prefix: string) {
  const before = value.slice(0, selectionStart);
  const selection = value.slice(selectionStart, selectionEnd);
  const after = value.slice(selectionEnd);
  const prefixed = selection
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");

  return {
    next: `${before}${prefixed}${after}`,
    cursorStart: selectionStart,
    cursorEnd: selectionStart + prefixed.length,
  };
}

function buildTableScaffold() {
  return [
    "| Column 1 | Column 2 |",
    "| --- | --- |",
    "| Row item | Detail |",
  ].join("\n");
}

function getSourceLabel(source: LessonPlanWorkspaceSource) {
  return source.subjectCode ? `${source.title} • ${source.subjectCode}` : source.title;
}

function getTemplateSectionLabels(template: LessonPlanWorkspaceTemplate | null) {
  return template?.sectionDefinitions.map((section) => section.label) ?? [];
}

export function LessonPlanWorkspaceScreen({
  schoolId,
  workspace,
  onOutputTypeChange,
  onRemoveSource,
  onOpenLibrary,
  onSaveDraft,
  onGenerateDraft,
}: LessonPlanWorkspaceScreenProps) {
  const [title, setTitle] = useState(workspace.draft.title);
  const [documentState, setDocumentState] = useState(workspace.draft.documentState);
  const [plainText, setPlainText] = useState(workspace.draft.plainText);
  const [revisionNumber, setRevisionNumber] = useState(workspace.draft.revisionNumber);
  const [lastSavedAt, setLastSavedAt] = useState(workspace.draft.lastSavedAt);
  const revisionRef = useRef(workspace.draft.revisionNumber);
  const [lastSavedSignature, setLastSavedSignature] = useState(
    JSON.stringify({ title: workspace.draft.title, documentState: workspace.draft.documentState })
  );
  const lastSavedSignatureRef = useRef(lastSavedSignature);
  const convex = useConvex();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDrawerClosing, setIsDrawerClosing] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"sources" | "history">("sources");

  const closeDrawer = useCallback(() => {
    setIsDrawerClosing(true);
  }, []);

  const handleDrawerAnimationEnd = useCallback((e: AnimationEvent<HTMLDivElement>) => {
    if (isDrawerClosing && e.animationName === "slide-out-to-bottom") {
      setIsSidebarOpen(false);
      setIsDrawerClosing(false);
    }
  }, [isDrawerClosing]);
  const [isRestoring, setIsRestoring] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error" | "conflict">("idle");
  const connection = useDraftConnection();
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStatusIndex, setGenerationStatusIndex] = useState(0);
  const [generationStartedAt, setGenerationStartedAt] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const retrySaveRef = useRef(false);
  const editorRef = useRef({ title, documentState, plainText });
  // Sync committed editor values synchronously on commit so async save/generate callbacks
  // cannot observe stale ref state between commit and passive effects.
  useLayoutEffect(() => {
    editorRef.current = { title, documentState, plainText };
  }, [title, documentState, plainText]);
  const editorSignature = useCallback(() => JSON.stringify({ title: editorRef.current.title,
    documentState: editorRef.current.documentState }), []);

  const handleRestoreRevision = async (revisionId: string) => {
    try {
      setIsRestoring(true);
      const content = await convex.query(
        "functions/academic/lessonKnowledgeLessonPlans:getTeacherInstructionArtifactRevisionContent" as never,
        { ...(schoolId ? { schoolId } : {}), revisionId } as never
      ) as { title: string; documentState: string; plainText: string };

      if (content) {
        setTitle(content.title);
        setDocumentState(content.documentState);
        setPlainText(content.plainText);
        setSaveState("idle");
      }
    } catch (error) {
      console.error("Failed to restore revision:", error);
    } finally {
      setIsRestoring(false);
    }
  };

  const signature = useMemo(
    () => JSON.stringify({ title, documentState }),
    [title, documentState]
  );
  const dirty = signature !== lastSavedSignature;
  const canGenerate = workspace.canGenerate && !isGenerating;
  const canAutosave = workspace.canAutosave;
  const generationStatusMessage = generationStatusMessages[generationStatusIndex] ?? generationStatusMessages[0];

  const generationBlockedReason = useMemo(() => {
    if (canGenerate || isGenerating) return null;
    if (!workspace.template) {
      return "No lesson template is configured for this subject and level. An administrator can configure templates under Setup > Lesson Templates.";
    }
    const minSources = workspace.template.objectiveMinimums.minimumSourceMaterials ?? 1;
    if (workspace.selectedSources.length < minSources) {
      return `This template requires at least ${minSources} source material${minSources === 1 ? "" : "s"} attached from the library before generating. Click "+ Library" on the left to attach materials.`;
    }
    if (workspace.warnings.length > 0) {
      return workspace.warnings[0];
    }
    const subjectId = workspace.planningContext?.subjectId ?? workspace.sourceContext.subjectId;
    const level = workspace.planningContext?.level ?? workspace.sourceContext.level;
    if (!subjectId || !level) {
      return "Resolve a valid subject and level context before generating a draft.";
    }
    return "Generation is currently unavailable for this context.";
  }, [canGenerate, isGenerating, workspace.template, workspace.selectedSources.length, workspace.warnings, workspace.planningContext, workspace.sourceContext]);

  const pushNotice = useCallback((type: "success" | "error", message: string) => {
    if (type === "success") {
      appToast.success(message);
      return;
    }

    appToast.error(message);
  }, []);

  const applyToolbarAction = useCallback(
    (actionId: (typeof toolbarActions)[number]["id"]) => {
      const element = textareaRef.current;
      if (!element) {
        return;
      }

      const value = documentState;
      const start = element.selectionStart ?? value.length;
      const end = element.selectionEnd ?? value.length;
      let result: { next: string; cursorStart: number; cursorEnd: number };

      switch (actionId) {
        case "heading1":
          result = prefixSelectionLines(value, start, end, "# ");
          break;
        case "heading2":
          result = prefixSelectionLines(value, start, end, "## ");
          break;
        case "bullets":
          result = prefixSelectionLines(value, start, end, "- ");
          break;
        case "checklist":
          result = prefixSelectionLines(value, start, end, "- [ ] ");
          break;
        case "link": {
          const selection = value.slice(start, end).trim() || "link text";
          result = insertTextAtSelection(element, value, `[${selection}](https://)`, true);
          break;
        }
        case "table": {
          const scaffold = `${buildTableScaffold()}\n`;
          result = insertTextAtSelection(element, value, scaffold, false);
          break;
        }
      }

      setDocumentState(result.next);
      setPlainText(markdownToPlainText(result.next));
      window.requestAnimationFrame(() => {
        element.focus();
        element.setSelectionRange(result.cursorStart, result.cursorEnd);
      });
    },
    [documentState]
  );

  const persistOnce = useCallback(
    async (mode: "manual" | "autosave") => {
      if (!canAutosave) throw new Error("Saving is unavailable for this planning context.");
      if (!connection.authenticated || connection.accountId === null) throw new Error("Sign in again before saving. Edits remain in this tab.");
      if (!connection.connected) throw new Error("Connection lost. Reconnect and explicitly save; this draft is not saved yet.");
      if (!workspace.planningContext?.subjectId && (!workspace.sourceContext.subjectId || !workspace.sourceContext.level)) {
        throw new Error("Resolve a valid planning context before saving.");
      }

      const snapshot = editorRef.current;
      const snapshotSignature = JSON.stringify({ title: snapshot.title, documentState: snapshot.documentState });
      setSaveState("saving");
      try {
        const result = await onSaveDraft({
          ...snapshot,
          expectedRevisionNumber: revisionRef.current,
        });
        revisionRef.current = result.revisionNumber;
        setRevisionNumber(result.revisionNumber);
        setLastSavedAt(result.savedAt);
        const savedSignature = JSON.stringify({ title: result.title, documentState: result.documentState });
        lastSavedSignatureRef.current = savedSignature;
        setLastSavedSignature(savedSignature);
        if (editorSignature() === snapshotSignature) {
          editorRef.current = { title: result.title, documentState: result.documentState, plainText: result.plainText };
          setTitle(result.title);
          setDocumentState(result.documentState);
          setPlainText(result.plainText);
        }
        setSaveState("saved");
        if (mode === "manual") pushNotice("success", `Saved revision ${result.revisionNumber}.`);
      } catch (error) {
        setSaveState(draftErrorCode(error) === "CONFLICT" ? "conflict" : "error");
        throw error;
      }
    }, [canAutosave, connection.accountId, connection.authenticated, connection.connected, editorSignature, onSaveDraft, pushNotice, workspace.planningContext?.subjectId, workspace.sourceContext.level, workspace.sourceContext.subjectId]
  );

  const persistDraft = useCallback(async (mode: "manual" | "autosave") => {
    if (saveInFlightRef.current) {
      retrySaveRef.current = true;
      await saveInFlightRef.current;
      return;
    }
    do {
      retrySaveRef.current = false;
      const operation = persistOnce(mode);
      saveInFlightRef.current = operation;
      try {
        await operation;
      } finally {
        if (saveInFlightRef.current === operation) saveInFlightRef.current = null;
      }
    } while (retrySaveRef.current && saveState !== "conflict");
  }, [persistOnce, saveState]);

  useEffect(() => {
    if (!dirty || !canAutosave || isGenerating || !connection.connected || !connection.authenticated || saveState === "conflict") return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistDraft("autosave").catch((error) => {
        pushNotice("error", getUserFacingErrorMessage(error, "Failed to save draft."));
      });
    }, 1200);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [canAutosave, connection.authenticated, connection.connected, dirty, isGenerating, persistDraft, pushNotice, saveState, signature]);

  const handleManualSave = useCallback(async () => {
    if (isGenerating || isRestoring) throw new Error("Wait for the planning operation to finish before leaving.");
    if (!dirty) {
      pushNotice("success", "No changes to save.");
      return;
    }
    try {
      await persistDraft("manual");
    } catch (error) {
      pushNotice("error", getUserFacingErrorMessage(error, "Failed to save draft."));
      throw error;
    }
  }, [dirty, isGenerating, isRestoring, persistDraft, pushNotice]);

  const discardLocalChanges = useCallback(() => {
    revisionRef.current = workspace.draft.revisionNumber;
    setRevisionNumber(workspace.draft.revisionNumber);
    setLastSavedAt(workspace.draft.lastSavedAt);
    setTitle(workspace.draft.title);
    setDocumentState(workspace.draft.documentState);
    setPlainText(workspace.draft.plainText);
    const latestSignature = JSON.stringify({ title: workspace.draft.title, documentState: workspace.draft.documentState });
    lastSavedSignatureRef.current = latestSignature;
    setLastSavedSignature(latestSignature);
    setSaveState("idle");
  }, [workspace.draft]);
  const requestDeparture = useDirtyForm({
    name: "Teacher planning draft",
    isDirty: dirty || isGenerating || isRestoring,
    save: handleManualSave,
    discard: () => {
      if (isGenerating || isRestoring) throw new Error("Wait for the planning operation to finish before leaving.");
      discardLocalChanges();
    },
  });
  const loadLatestRevision = useCallback(() => {
    if (workspace.draft.revisionNumber <= revisionRef.current) return;
    discardLocalChanges();
    pushNotice("success", `Loaded latest revision ${workspace.draft.revisionNumber}.`);
  }, [discardLocalChanges, pushNotice, workspace.draft.revisionNumber]);
  const hasNewerReactiveRevision = workspace.draft.revisionNumber > revisionNumber;

  useEffect(() => {
    if (!isGenerating) {
      setGenerationStatusIndex(0);
      setGenerationStartedAt(null);
      return;
    }

    const timer = window.setInterval(() => {
      setGenerationStatusIndex((current) => (current + 1) % generationStatusMessages.length);
    }, 3200);

    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const handleGenerate = useCallback(async () => {
    if (!canGenerate) {
      return;
    }

    setIsGenerating(true);
    setGenerationStatusIndex(0);
    setGenerationStartedAt(Date.now());
    try {
      if (dirty) await persistDraft("manual");
      const generationSignature = editorSignature();
      if (generationSignature !== lastSavedSignatureRef.current) {
        throw new Error("The draft changed while saving. Save the current edits before generating.");
      }
      const result = await onGenerateDraft();
      revisionRef.current = result.revisionNumber;
      setRevisionNumber(result.revisionNumber);
      setLastSavedAt(result.savedAt);
      const generatedSignature = JSON.stringify({ title: result.title, documentState: result.documentState });
      lastSavedSignatureRef.current = generatedSignature;
      setLastSavedSignature(generatedSignature);
      if (editorSignature() !== generationSignature) {
        setSaveState("idle");
        pushNotice("error", "The generated draft was saved, but newer local edits remain. Review and save those edits before generating again.");
        return;
      }
      editorRef.current = { title: result.title, documentState: result.documentState, plainText: result.plainText };
      setTitle(result.title);
      setDocumentState(result.documentState);
      setPlainText(result.plainText);
      setSaveState("saved");
      const repairSuffix = result.generationMeta?.repaired ? " Automatically repaired to match the school template." : "";
      pushNotice("success", `Generated ${workspace.outputTypeLabel.toLowerCase()} revision ${result.revisionNumber}.${repairSuffix}`);
    } catch (error) {
      setSaveState(draftErrorCode(error) === "CONFLICT" ? "conflict" : "error");
      pushNotice("error", getUserFacingErrorMessage(error, "Generation failed."));
    } finally {
      setIsGenerating(false);
    }
  }, [canGenerate, dirty, editorSignature, onGenerateDraft, persistDraft, pushNotice, workspace.outputTypeLabel]);

  const handleOutputTypeChange = useCallback(
    async (next: LessonPlanWorkspaceOutputType) => {
      if (next === workspace.outputType) return;
      if (!await requestDeparture({ kind: "close" })) return;
      onOutputTypeChange(next);
    },
    [onOutputTypeChange, requestDeparture, workspace.outputType]
  );

  const draftStatus: DraftStatus = dirty && !connection.authenticated
    ? "reauth_required"
    : dirty && !connection.connected
      ? "connection_lost"
      : saveState === "conflict"
        ? "conflict"
        : saveState === "error"
          ? "save_failed"
          : saveState;
  const requiredSections = workspace.template?.sectionDefinitions.filter((section) => section.required) ?? [];
  const progressSections = [
    { id: "title", title: "Title", isValid: Boolean(title.trim()) },
    ...requiredSections.map((section) => {
      const heading = new RegExp(`^#{1,6}\\s+${section.label.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\s*$`, "im");
      const isValid = heading.test(documentState);
      return { id: section.id, title: section.label, isValid, hasError: !isValid && Boolean(documentState.trim()) };
    }),
  ];
  const openLibrary = async () => {
    if (await requestDeparture({ kind: "close" })) onOpenLibrary();
  };
  const removeSource = async (sourceId: string) => {
    if (await requestDeparture({ kind: "close" })) onRemoveSource(sourceId);
  };

  return (
    <div className="h-full flex flex-col xl:flex-row min-h-0 overflow-hidden relative">
      <DraftHeaderStatus><div className="flex items-center gap-2 text-[11px]">
        {draftStatus !== "connection_lost" && <DraftStatusIndicator status={draftStatus} lastSavedAt={lastSavedAt} />}
        {dirty && (draftStatus === "idle" || draftStatus === "connection_lost") && <span>Unsaved draft</span>}
        {dirty && <button type="button" onClick={() => void handleManualSave().catch(() => {})} disabled={!connection.connected || !connection.authenticated || saveState === "conflict" || saveState === "saving"}>Retry save</button>}
        {saveState === "conflict" && <button type="button" onClick={loadLatestRevision} disabled={!hasNewerReactiveRevision}>Load latest revision</button>}
      </div></DraftHeaderStatus>
      <MobileProgressIndicator
        mode="sections"
        topOffset="top-0"
        sections={progressSections}
        draftStatus={draftStatus}
        lastSavedAt={lastSavedAt}
      />
      {/* ── LEFT COLUMN: Library Attachments (Pinned on desktop with internal scroll) ── */}
      <aside className="hidden xl:block w-[260px] 2xl:w-[280px] shrink-0 h-full overflow-y-auto border-r border-ui-border p-4 space-y-4 custom-scrollbar bg-ui-surface-subtle">
        <section className="rounded-xl border border-ui-border bg-ui-surface p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.15em] text-ui-fg-muted">Library</p>
              <h2 className="mt-0.5 text-xs font-bold tracking-tight text-ui-fg">Attachments</h2>
            </div>
            <button
              type="button"
              onClick={() => void openLibrary()}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-ui-border bg-ui-surface px-2.5 text-[10px] font-bold text-ui-fg transition-all hover:bg-ui-surface-subtle cursor-pointer"
            >
              <BookOpenText className="h-3 w-3" />
              Library
            </button>
          </div>

          <div className="mt-4 space-y-2">
            {workspace.selectedSources.length > 0 ? (
              workspace.selectedSources.map((source) => (
                <div key={source._id} className="group relative rounded-lg border border-ui-border bg-ui-surface p-2.5 transition hover:border-ui-border">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[10px] font-bold text-ui-fg">{source.title}</p>
                      <p className="mt-0.5 text-[8px] font-medium text-ui-fg-muted uppercase tracking-wider">{source.sourceType.replace("_", " ")}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove source ${source.title}`}
                      onClick={() => void removeSource(source._id)}
                      className="opacity-0 group-hover:opacity-100 p-1 text-ui-fg-muted hover:text-status-error-fg transition-all cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded bg-ui-surface-subtle px-1 py-0.5 text-[7px] font-black uppercase tracking-tighter text-ui-fg-muted">
                      {source.visibility.replace("_", " ")}
                    </span>
                    <span className="rounded bg-ui-surface-subtle px-1 py-0.5 text-[7px] font-black uppercase tracking-tighter text-ui-fg-muted">
                      {source.reviewStatus}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-lg border border-dashed border-ui-border bg-ui-surface-subtle p-4 text-[10px] text-ui-fg-muted text-center">
                No attachments loaded.
              </div>
            )}
          </div>
        </section>
      </aside>

      {/* ── MIDDLE COLUMN: Main Content Area (Independent smooth scrolling) ── */}
      <section aria-label="Draft editor" className="flex-1 min-w-0 h-full overflow-y-auto p-4 md:p-6 lg:p-8 custom-scrollbar">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* FAB for Mobile Resources */}
          <div className="fixed bottom-6 right-6 z-40 xl:hidden">
            <button
              onClick={() => setIsSidebarOpen(true)}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-ui-accent text-ui-accent-contrast shadow-2xl shadow-slate-950/40 ring-4 ring-ui-surface transition-all hover:scale-110 active:scale-95 cursor-pointer"
            >
              <Layers className="h-6 w-6" />
              {workspace.selectedSourceCount + workspace.revisions.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-status-error-bg text-[10px] font-black text-status-error-fg ring-2 ring-ui-surface">
                  {workspace.selectedSourceCount + workspace.revisions.length}
                </span>
              )}
            </button>
          </div>

          <section className="rounded-2xl border border-ui-border bg-ui-surface p-4 shadow-xs md:p-6 lg:p-7">
            <div className="flex flex-col gap-6">
              {/* Output Tabs & Sync Status */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1 rounded-lg border border-ui-border bg-ui-surface-subtle p-1">
                  {outputTypeOptions.map((option) => {
                    const selected = option.value === workspace.outputType;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => handleOutputTypeChange(option.value)}
                        className={`rounded px-2.5 py-1 text-[9px] font-black uppercase tracking-tight transition-all cursor-pointer ${
                          selected 
                            ? "bg-ui-surface text-ui-fg shadow-2xs ring-1 ring-ui-border"
                            : "text-ui-fg-muted hover:text-ui-fg"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>


              </div>

              {/* Primary Topic Title */}
              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-ui-fg sm:text-2xl">
                  {workspace.outputTypeLabel}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-[0.1em] text-ui-fg-muted">Sources</span>
                    <span className="text-[10px] font-bold text-ui-fg">{workspace.selectedSourceCount}</span>
                  </div>
                  <div className="h-3 w-[1px] bg-ui-surface-subtle" />
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-[0.1em] text-ui-fg-muted">Revision</span>
                    <span className="text-[10px] font-bold text-ui-fg">v{revisionNumber || workspace.draft.revisionNumber || 0}</span>
                  </div>
                  <div className="h-3 w-[1px] bg-ui-surface-subtle" />
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black uppercase tracking-[0.1em] text-ui-fg-muted">Modified</span>
                    <span className="text-[10px] font-bold text-ui-fg">{formatRelativeTime(lastSavedAt)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 space-y-4">
              <input
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setSaveState("idle");
                }}
                className="w-full rounded-xl border border-ui-border bg-ui-surface px-4 py-2.5 text-sm font-bold text-ui-fg outline-none transition-all focus:border-ui-border focus:ring-2 focus:ring-ui-accent-fg"
                placeholder="Document Title..."
              />

              <div className="rounded-xl border border-ui-border bg-ui-surface-subtle p-1">
                <div className="flex flex-wrap gap-0.5 mb-1 p-1 border-b border-ui-border overflow-x-auto no-scrollbar">
                  {toolbarActions.map((action) => {
                    const Icon = action.icon;
                    return (
                      <button
                        key={action.id}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => applyToolbarAction(action.id)}
                        className="shrink-0 inline-flex h-7 items-center gap-1 rounded border border-transparent bg-transparent px-2 text-[10px] font-bold text-ui-fg-muted transition-all hover:bg-ui-surface hover:text-ui-fg hover:shadow-2xs cursor-pointer"
                      >
                        <Icon className="h-3 w-3" />
                        <span className="hidden sm:inline">{action.label}</span>
                      </button>
                    );
                  })}
                </div>

                <textarea
                  ref={textareaRef}
                  value={documentState}
                  onChange={(event) => {
                    setDocumentState(event.target.value);
                    setPlainText(markdownToPlainText(event.target.value));
                    setSaveState("idle");
                  }}
                  rows={24}
                  className="min-h-[45vh] xl:min-h-[55vh] w-full rounded-lg border-none bg-ui-surface px-5 py-4 text-sm leading-relaxed text-ui-fg outline-none transition-all placeholder:text-ui-fg-muted resize-none font-mono"
                  placeholder="Start drafting..."
                />
              </div>

              {isGenerating || isRestoring ? (
                <div className="rounded-xl border border-status-warning-border bg-status-warning-bg px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-status-warning-fg" />
                    <span className="text-[10px] font-bold text-status-warning-fg tracking-tight">
                      {isRestoring ? "Restoring revision content..." : generationStatusMessage}
                    </span>
                  </div>
                  <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-status-warning-bg">
                    <div className="h-full w-1/3 animate-[shimmer_1.5s_infinite] bg-status-warning-border" />
                  </div>
                </div>
              ) : null}

              {generationBlockedReason && (
                <div className="flex items-start gap-2.5 rounded-xl border border-status-warning-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning-fg">
                  <AlertTriangle className="h-4 w-4 text-status-warning-fg shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-[11px] text-status-warning-fg">Draft Generation Notice</p>
                    <p className="text-[11px] leading-relaxed text-status-warning-fg">{generationBlockedReason}</p>
                  </div>
                </div>
              )}

              <p role="status" className="text-sm">Generation uses your school&apos;s AI allowance. Check the allowance before starting: a failed run may still use part of it.</p>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-ui-border">
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:gap-1.5">
                  {saveState === "conflict" && (
                    <button
                      type="button"
                      onClick={loadLatestRevision}
                      disabled={!hasNewerReactiveRevision}
                      className="inline-flex disabled:opacity-50 h-9 items-center justify-center rounded-xl border border-status-warning-border bg-status-warning-bg px-3.5 text-[10px] font-bold text-status-warning-fg"
                    >
                      Load latest revision
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleManualSave().catch(() => {})}
                    disabled={isGenerating || !dirty || saveState === "saving" || saveState === "conflict" || !canAutosave}
                    className={workspaceControlClass}
                  >
                    {saveState === "saving" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                    Save draft
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={!canGenerate}
                    title={generationBlockedReason ?? undefined}
                    className={workspacePrimaryClass}
                  >
                    {isGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                    {isGenerating ? "Reviewing or generating…" : "Review and generate"}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </section>

      {/* ── RIGHT COLUMN: Structure & History Snapshots (Pinned on desktop with internal scroll) ── */}
      <aside className="hidden xl:block w-[280px] 2xl:w-[300px] shrink-0 h-full overflow-y-auto border-l border-ui-border p-4 space-y-4 custom-scrollbar bg-ui-surface-subtle">
        <section className="rounded-xl border border-ui-border bg-ui-surface p-3.5 shadow-2xs">
          <p className="text-[9px] font-black uppercase tracking-[0.15em] text-ui-fg-muted">Structure</p>
          <h2 className="mt-0.5 text-xs font-bold tracking-tight text-ui-fg">Resolved Template</h2>
          {workspace.template ? (
            <div className="mt-4 space-y-2">
              <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2">
                <p className="text-[10px] font-bold text-ui-fg">{workspace.template.title}</p>
                <p className="mt-0.5 text-[9px] text-ui-fg-muted truncate">{workspace.template.resolutionPath}</p>
              </div>
              <div className="rounded-lg border border-ui-border bg-ui-surface-subtle p-2 text-[9px] text-ui-fg-muted">
                <p className="font-bold text-ui-fg">Required Sections</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {getTemplateSectionLabels(workspace.template).map((label) => (
                    <span key={label} className="rounded border border-ui-border bg-ui-surface px-1 py-0.5 font-bold text-[9px] text-ui-fg-muted">
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-status-warning-border bg-status-warning-bg p-2.5 text-xs space-y-1 text-status-warning-fg">
              <p className="font-bold text-[10px] text-status-warning-fg flex items-center gap-1.5">
                <AlertTriangle className="h-3 w-3 text-status-warning-fg" />
                No Template Active
              </p>
              <p className="text-[9px] leading-relaxed text-status-warning-fg">
                An administrator must configure a lesson template in Setup &gt; Lesson Templates.
              </p>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-ui-border bg-ui-surface p-3.5 shadow-2xs">
          <p className="text-[9px] font-black uppercase tracking-[0.15em] text-ui-fg-muted">History</p>
          <h2 className="mt-0.5 text-xs font-bold tracking-tight text-ui-fg">Snapshots</h2>
          <div className="mt-3 space-y-1.5 custom-scrollbar">
            {workspace.revisions.length > 0 ? (
              workspace.revisions.map((revision) => (
                <button
                  key={revision._id}
                  onClick={() => handleRestoreRevision(revision._id)}
                  className="w-full text-left rounded-lg border border-ui-border bg-ui-surface-subtle p-2 transition hover:border-ui-border hover:bg-ui-surface cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-bold text-ui-fg">v{revision.revisionNumber}</p>
                    <span className="text-[8px] font-bold text-ui-fg-muted">
                      {new Date(revision.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </span>
                  </div>
                  <p className="mt-1 text-[9px] leading-relaxed text-ui-fg-muted line-clamp-2">{revision.snippet}</p>
                </button>
              ))
            ) : (
              <div className="rounded-lg border border-dashed border-ui-border bg-ui-surface-subtle p-3 text-[10px] text-ui-fg-muted text-center">
                No snapshots yet.
              </div>
            )}
          </div>
        </section>
      </aside>

      {isSidebarOpen && createPortal(
        <div
          className={`fixed inset-0 z-[9999] flex flex-col bg-[var(--melo-scrim)] backdrop-blur-md xl:hidden ${
            isDrawerClosing ? "animate-out fade-out duration-250" : "animate-in fade-in duration-300"
          }`}
          onClick={closeDrawer}
        >
          <div
            className={`mt-auto flex max-h-[85vh] w-full flex-col rounded-t-[2.5rem] bg-ui-surface shadow-[0_-20px_50px_-12px_rgba(0,0,0,0.3)] ${
              isDrawerClosing ? "animate-out slide-out-to-bottom duration-250" : "animate-in slide-in-from-bottom duration-300"
            }`}
            onClick={(e) => e.stopPropagation()}
            onAnimationEnd={handleDrawerAnimationEnd}
          >
            {/* Handle Bar */}
            <div className="mx-auto mt-3 h-1 w-12 rounded-full bg-ui-surface-subtle" />
            
            {/* Drawer Header */}
            <div className="flex items-center justify-between px-8 pt-6 pb-4">
              <div className="flex gap-6">
                <button 
                  onClick={() => setDrawerTab("sources")}
                  className={`relative pb-2 text-[10px] font-black uppercase tracking-[0.2em] transition-all ${drawerTab === "sources" ? "text-ui-fg" : "text-ui-fg-muted"}`}
                >
                  Sources
                  {drawerTab === "sources" && <div className="absolute bottom-0 left-0 h-0.5 w-full bg-ui-accent" />}
                </button>
                <button 
                  onClick={() => setDrawerTab("history")}
                  className={`relative pb-2 text-[10px] font-black uppercase tracking-[0.2em] transition-all ${drawerTab === "history" ? "text-ui-fg" : "text-ui-fg-muted"}`}
                >
                  History
                  {drawerTab === "history" && <div className="absolute bottom-0 left-0 h-0.5 w-full bg-ui-accent" />}
                </button>
              </div>
              <button
                onClick={closeDrawer}
                className="rounded-full bg-ui-surface-subtle p-2 text-ui-fg transition-all active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="overflow-y-auto px-8 pb-12 pt-4 no-scrollbar">
              {drawerTab === "sources" ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">Attached ({workspace.selectedSourceCount})</p>
                    <button onClick={() => void openLibrary()} className="text-[10px] font-bold text-ui-fg underline underline-offset-4 decoration-ui-border">Library</button>
                  </div>
                  <div className="grid gap-3">
                    {workspace.selectedSources.map(source => (
                      <div key={source._id} className="rounded-2xl border border-ui-border bg-ui-surface-subtle p-4">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="truncate text-[11px] font-bold text-ui-fg">{source.title}</p>
                            <p className="mt-1 text-[8px] font-black uppercase tracking-widest text-ui-fg-muted">{source.sourceType}</p>
                          </div>
                          <button onClick={() => void removeSource(source._id)} className="text-[10px] font-black uppercase text-status-error-fg">Remove</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">Snapshots ({workspace.revisions.length})</p>
                  <div className="grid gap-3">
                    {workspace.revisions.map(rev => (
                      <button
                         key={rev._id}
                         onClick={() => { handleRestoreRevision(rev._id); closeDrawer(); }}
                         className="w-full text-left rounded-2xl border border-ui-border bg-ui-surface-subtle p-4 transition-all active:bg-ui-surface active:ring-4 active:ring-ui-accent-fg"
                       >
                        <div className="flex justify-between items-center">
                          <p className="text-[10px] font-black text-ui-fg uppercase tracking-widest">v{rev.revisionNumber}</p>
                          <span className="text-[8px] font-bold text-ui-fg-muted">{new Date(rev.createdAt).toLocaleDateString()}</span>
                        </div>
                        <p className="mt-2 text-[11px] leading-relaxed text-ui-fg-muted line-clamp-2">{rev.snippet}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
