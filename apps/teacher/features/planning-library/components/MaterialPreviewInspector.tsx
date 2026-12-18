"use client";

import { useId, type ReactNode, type Ref } from "react";
import { StatusBadge, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Shield,
  User,
  X,
  Layers,
  FileSearch,
  Sparkles,
} from "lucide-react";
import { TeacherKnowledgeMaterialSourceProofResponse, TeacherLibraryMaterial } from "../types";
import { badgeTone, formatTimestamp, isSupportedUploadContentType } from "../constants";
import { cn } from "@/lib/utils";

interface MaterialPreviewInspectorProps {
  material: TeacherLibraryMaterial | null;
  sourceProof: TeacherKnowledgeMaterialSourceProofResponse | undefined;
  isSourceProofLoading: boolean;
  isSelectedAsSource: boolean;
  onToggleSelection: () => void;
  onEdit: (trigger: HTMLButtonElement) => void;
  editButtonRef?: Ref<HTMLButtonElement>;
  onClose?: () => void;
  onRetry?: () => void;
  variant?: "default" | "sheet";
  className?: string;
}

function formatBytes(size: number | null) {
  if (!size) return "N/A";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function statusLabel(value: string) {
  return value.replace(/_/g, " ");
}

export function MaterialPreviewInspector({
  material,
  sourceProof,
  isSourceProofLoading,
  isSelectedAsSource,
  onToggleSelection,
  onEdit,
  editButtonRef,
  onClose,
  onRetry,
  variant = "default",
  className,
}: MaterialPreviewInspectorProps) {
  const isSheetVariant = variant === "sheet";
  const textUnavailableId = useId();
  if (!material) {
    return (
      <aside className={cn("flex h-full flex-col items-center justify-center bg-surface-200 p-8", className)}>
        <div className="flex flex-col items-center justify-center text-center">
          <div className="mb-5 rounded-2xl bg-white p-5 text-slate-300 shadow-sm ring-1 ring-slate-950/5">
            <FileSearch className="h-8 w-8" />
          </div>
          <h3 className="font-display text-sm font-black uppercase tracking-[0.2em] text-slate-950">
            Source Inspector
          </h3>
          <p className="mt-2 max-w-[220px] text-[11px] font-medium leading-relaxed text-slate-400">
            Select a catalog entry to inspect its content.
          </p>
        </div>
      </aside>
    );
  }

  const proof = sourceProof?.materialId === material._id ? sourceProof.sourceProof : null;
  const originalUrl = proof?.originalFileUrl ?? null;
  const canMiniPreview = Boolean(
    originalUrl &&
      proof?.originalFileContentType &&
      (proof.originalFileContentType.startsWith("image/") || isSupportedUploadContentType(proof.originalFileContentType))
  );
  const hasTrimmedSourcePdf = material.sourceFileMode === "selected_pages";
  const isTrimmingSelectedPdf = Boolean(
    material.selectedPageRanges &&
      !hasTrimmedSourcePdf &&
      (material.processingStatus === "queued" || material.processingStatus === "extracting")
  );
  const previewKey = [
    material._id,
    material.sourceFileMode ?? "original",
    material.sourcePdfPageCount ?? "unknown-pages",
    material.processingStatus,
    originalUrl ?? "no-url",
  ].join(":" );

  return (
    <aside className={cn(isSheetVariant ? "bg-ui-surface" : "flex h-full flex-col bg-surface-200", className)}>
      {/* ── Sticky Header: Identity + Close ── */}
      {!isSheetVariant && (
        <div className="sticky top-0 z-10 border-b border-slate-200/70 bg-white/90 backdrop-blur-md px-6 py-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-white">
                  <FileText className="h-4 w-4" />
                </div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                  {material.subjectCode || material.subjectName} · {material.level}
                </p>
              </div>
              <h2 className="font-display text-lg font-black tracking-tight text-slate-950 leading-tight line-clamp-2">
                {material.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition hover:text-slate-950 hover:border-slate-300"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Badges – inline with header */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className={cn("inline-flex h-5 items-center rounded-md border px-1.5 text-[9px] font-black uppercase tracking-[0.12em]", badgeTone("visibility", material.visibility))}>
              {statusLabel(material.visibility)}
            </span>
            <span className={cn("inline-flex h-5 items-center rounded-md border px-1.5 text-[9px] font-black uppercase tracking-[0.12em]", badgeTone("processing", material.processingStatus))}>
              {statusLabel(material.processingStatus)}
            </span>
            {material.reviewStatus !== "approved" && (
              <span className={cn("inline-flex h-5 items-center rounded-md border px-1.5 text-[9px] font-black uppercase tracking-[0.12em]", badgeTone("review", material.reviewStatus))}>
                {statusLabel(material.reviewStatus)}
              </span>
            )}
          </div>
        </div>
      )}

      <div className={isSheetVariant ? undefined : "flex-1 overflow-y-auto custom-scrollbar"}>
        {isSheetVariant && (
          <div className="space-y-2 border-b border-ui-border pb-3">
            <p className="text-sm font-bold text-ui-fg">{material.subjectName || material.subjectCode} · {material.level}</p>
            <div className="flex flex-wrap gap-1.5">
              <StatusBadge label={statusLabel(material.visibility)} />
              <StatusBadge label={statusLabel(material.processingStatus)} tone={material.processingStatus === "ready" ? "success" : material.processingStatus === "failed" ? "error" : "warning"} />
              {material.reviewStatus !== "approved" && <StatusBadge label={statusLabel(material.reviewStatus)} />}
            </div>
          </div>
        )}

        {/* Inline Metadata */}
        <div className={cn("space-y-2.5 border-b", isSheetVariant ? "border-ui-border py-3" : "border-slate-100 px-6 py-4")}>
          <MetaRow icon={<User className="h-3.5 w-3.5" />} label="Owner" value={material.ownerName} />
          <MetaRow icon={<Clock className="h-3.5 w-3.5" />} label="Added" value={formatTimestamp(material.createdAt)} />
          <MetaRow icon={<Layers className="h-3.5 w-3.5" />} label="Topic" value={material.topicTitle ?? material.topicLabel} />
          <MetaRow icon={<CheckCircle2 className="h-3.5 w-3.5" />} label="Index" value={`${material.chunkCount} chunks indexed`} />
          {material.selectedPageRanges && (
            <MetaRow icon={<Layers className="h-3.5 w-3.5" />} label="Indexed pages" value={`Pages ${material.selectedPageRanges}${material.pdfPageCount ? ` from ${material.pdfPageCount}-page PDF` : ""}`} />
          )}
          {material.description && (
            <p className={cn("pt-2 leading-relaxed", isSheetVariant ? "break-words text-sm text-ui-fg-muted" : "text-[12px] font-medium text-slate-500")}>{material.description}</p>
          )}
        </div>

        {/* Diagnostic / Status Banners */}
        {(material.processingStatus === "failed" || material.processingStatus === "ocr_needed") && (
          <div className="border-b border-status-warning-border bg-status-warning-bg px-4 py-3 text-status-warning-fg">
            <div className="flex items-start gap-3">
              <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-bold">
                  {material.processingStatus === "ocr_needed" ? "Text reading required" : "Text reading failed"}
                </p>
                <p id={textUnavailableId} className="text-xs leading-relaxed">
                  {material.processingStatus === "ocr_needed"
                    ? "This document has no readable text. Automatic text reading is currently unavailable, so upload a text-based copy."
                    : material.ingestionErrorMessage || "Text reading failed, and automatic retry is currently unavailable."}
                </p>
              </div>
            </div>
          </div>
        )}

        {(material.processingStatus === "queued" || material.processingStatus === "extracting") && (
          <div className="flex items-center gap-3 border-b border-status-info-border bg-status-info-bg px-4 py-3 text-status-info-fg">
            <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
            <p className="text-xs font-bold">
              {material.processingStatus === "extracting" ? "Reading file text…" : "Waiting to read file text."}
            </p>
          </div>
        )}

        {/* Original File Viewer */}
        <div className="border-b border-ui-border">
          <div className={cn("flex items-center justify-between py-3", !isSheetVariant && "px-6")}>
            <p className="text-xs font-bold text-ui-fg-muted">
              {isSourceProofLoading ? "Loading original file…" : proof?.originalFileState === "available" ? "Original file" : "No source file"}
            </p>
            {isSourceProofLoading && <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-ui-fg-muted" />}
          </div>

          {canMiniPreview ? (
            <div className={isSheetVariant ? "bg-ui-surface-subtle" : "border-t border-slate-100 bg-slate-50"}>
              {material.selectedPageRanges && (
                <div className={cn(
                  "border-b px-6 py-2 text-[10px] font-bold leading-relaxed",
                  hasTrimmedSourcePdf
                    ? "border-status-success-border bg-status-success-bg text-status-success-fg"
                    : "border-status-warning-border bg-status-warning-bg text-status-warning-fg"
                )}>
                  {hasTrimmedSourcePdf
                    ? `The PDF contains only the selected pages: ${material.selectedPageRanges}.`
                    : isTrimmingSelectedPdf
                      ? `Trimming the PDF to pages ${material.selectedPageRanges}.`
                      : `Pages ${material.selectedPageRanges} were indexed. The stored PDF still contains the full document.`}
                </div>
              )}
              {proof?.originalFileContentType?.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={previewKey} src={originalUrl ?? undefined} alt={`Preview of ${material.title}`} className="max-h-72 w-full object-contain" />
              ) : isTrimmingSelectedPdf ? (
                <div className={cn("flex flex-col items-center justify-center gap-3 text-center", isSheetVariant ? "bg-ui-surface px-4 py-5" : "h-72 bg-white")}>
                  <Loader2 aria-hidden="true" className="size-6 animate-spin text-ui-accent-fg" />
                  <p className="text-xs text-ui-fg-muted">Preparing the PDF preview.</p>
                </div>
              ) : !isSheetVariant ? (
                <iframe key={previewKey} title={`Preview of ${material.title}`} src={originalUrl ?? undefined} className="h-72 w-full bg-white" />
              ) : null}
            </div>
          ) : !isSourceProofLoading && proof && proof.originalFileState !== "available" ? (
            <div className={cn("mb-4 flex items-start gap-3 rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle p-4 text-ui-fg-muted", !isSheetVariant && "mx-6")}>
              <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <p className="text-xs leading-relaxed">
                {proof.originalFileNotice ?? "File unavailable."}
                {proof.originalFileContentType && (
                  <span className="ml-2 break-all text-xs font-bold">
                    {proof.originalFileContentType} · {formatBytes(proof.originalFileSize ?? null)}
                  </span>
                )}
              </p>
            </div>
          ) : null}
        </div>

        {/* Extracted Text */}
        <div className={isSheetVariant ? "py-4" : "px-6 py-5"}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {!isSheetVariant && <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />}
              <p className={isSheetVariant ? "text-xs font-bold text-ui-fg" : "text-[10px] font-black uppercase tracking-[0.2em] text-slate-400"}>Extracted text</p>
            </div>
            {proof && <p className={isSheetVariant ? "text-xs font-semibold tabular-nums text-ui-fg-muted" : "text-[10px] font-black tabular-nums text-slate-950"}>{proof.indexedPageSummary ?? `${proof.extractedTextChunkCount} segments`}</p>}
          </div>

          {proof?.extractedTextPreview ? (
            <div className={cn("relative rounded-xl border", isSheetVariant ? "border-ui-border bg-ui-surface-subtle" : "border-slate-100 bg-slate-50/50")}>
              <div className={cn("p-4", !isSheetVariant && "max-h-72 overflow-y-auto custom-scrollbar")}>
                <p className={cn("whitespace-pre-wrap break-words", isSheetVariant ? "text-sm leading-relaxed text-ui-fg" : "text-[13px] leading-[1.75] text-slate-700")}>{proof.extractedTextPreview}</p>
              </div>
              {!isSheetVariant && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 rounded-b-xl bg-gradient-to-t from-slate-50 to-transparent" />}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle py-6 text-center">
              <p className="text-xs text-ui-fg-muted">
                {isSourceProofLoading ? "Loading extracted text..." : "No extracted text available."}
              </p>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className={isSheetVariant ? "contents" : "sticky bottom-0 space-y-2 border-t border-slate-100 bg-white/95 px-6 py-4 backdrop-blur-sm"}>
          <div className="space-y-2">
            {(material.processingStatus === "failed" || material.processingStatus === "ocr_needed") && (
              <button
                type="button"
                disabled
                aria-describedby={textUnavailableId}
                className="flex min-h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-status-warning-bg text-xs font-bold text-status-warning-fg"
              >
                <Sparkles aria-hidden="true" className="size-3.5" />
                Text reading unavailable
              </button>
            )}
            {!isSheetVariant && (material.processingStatus === "queued" || material.processingStatus === "extracting") && (
              <div className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-status-info-border bg-status-info-bg text-xs font-bold text-status-info-fg">
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                {material.processingStatus === "queued" ? "Waiting to read file text" : "Reading file text…"}
              </div>
            )}
            {originalUrl && (
              <a
                href={originalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={isSheetVariant ? `${workspaceControlClass} w-full` : "flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 text-[10px] font-black uppercase tracking-[0.2em] text-white shadow-md shadow-slate-950/10 transition hover:bg-slate-800"}
              >
                <ExternalLink aria-hidden="true" className="size-3.5" />
                {material.selectedPageRanges && hasTrimmedSourcePdf ? "Open Trimmed PDF" : "Open Original"}
              </a>
            )}
            {material.selectedPageRanges && !hasTrimmedSourcePdf && !isTrimmingSelectedPdf && onRetry && material.processingStatus !== "failed" && material.processingStatus !== "ocr_needed" && (
              <button
                type="button"
                onClick={onRetry}
                className={`${workspaceControlClass} w-full text-status-warning-fg`}
              >
                <Loader2 aria-hidden="true" className="size-3.5" />
                Trim Stored PDF
              </button>
            )}
          </div>
          <div className={cn("grid grid-cols-2 gap-2", isSheetVariant && "sticky bottom-0 z-10 -mx-4 -mb-4 mt-3 border-t border-ui-border bg-ui-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]")}>
            <button type="button" disabled={!material.canSelectAsSource} onClick={onToggleSelection}
              className={isSheetVariant ? (isSelectedAsSource ? workspaceControlClass : workspacePrimaryClass) : cn(
                "flex h-10 items-center justify-center gap-2 rounded-xl px-3 text-[10px] font-black uppercase tracking-[0.15em] transition disabled:cursor-not-allowed disabled:opacity-50",
                isSelectedAsSource ? "border border-rose-100 bg-rose-50 text-rose-600 hover:bg-rose-100" : "bg-emerald-500 text-white shadow-md shadow-emerald-500/15 hover:bg-emerald-400",
              )}>
              <Shield aria-hidden="true" className="size-3.5" />
              {isSelectedAsSource ? "Remove" : "Use source"}
            </button>
            <button ref={editButtonRef} type="button"
              onClick={(event) => onEdit(event.currentTarget)}
              disabled={isSheetVariant && !material.canEdit}
              className={isSheetVariant ? workspaceControlClass : "flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-[10px] font-black uppercase tracking-[0.15em] text-slate-950 transition hover:bg-slate-50"}>
              <Pencil aria-hidden="true" className="size-3.5" />
              {isSheetVariant ? "Edit material" : "Manage"}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

function MetaRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex shrink-0 items-center gap-2 text-ui-fg-muted">
        {icon}
        <span className="text-[10px] font-black uppercase tracking-[0.15em]">{label}</span>
      </div>
      <p className="min-w-0 break-words text-right text-xs font-bold text-ui-fg">{value}</p>
    </div>
  );
}
