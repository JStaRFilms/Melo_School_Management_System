"use client";

import {
  Archive,
  ArrowRight,
  BadgeCheck,
  BookOpenText,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Database,
  Eye,
  EyeOff,
  FileText,
  Link2,
  Save,
  Shield,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { AdminSurface } from "@/components/ui/AdminSurface";
import type { SubjectRecord } from "@/types";

import type {
  KnowledgeLibraryDetailResponse,
  KnowledgeMaterialReviewStatus,
  KnowledgeMaterialVisibility,
} from "./types";

interface KnowledgeMaterialDetailPanelProps {
  detail: KnowledgeLibraryDetailResponse | null;
  subjects: SubjectRecord[];
  topics: Array<{
    _id: string;
    title: string;
    subjectId: string;
    subjectName: string;
    level: string;
    termId: string;
    status: string;
  }>;
  onClose?: () => void;
  levelOptions: Array<{ value: string; label: string }>;
  onSaveDetails: (args: {
    materialId: string;
    title: string;
    description?: string;
    subjectId: string;
    level: string;
    topicLabel: string;
    topicId?: string;
  }) => Promise<void>;
  onCreateTopic: (args: {
    title: string;
    summary?: string;
    subjectId: string;
    level: string;
  }) => Promise<{
    _id: string;
    title: string;
    subjectId: string;
    subjectName: string;
    level: string;
    termId: string;
    status: "draft" | "active" | "retired";
  }>;
  onSaveState: (args: {
    materialId: string;
    visibility?: KnowledgeMaterialVisibility;
    reviewStatus?: KnowledgeMaterialReviewStatus;
  }) => Promise<void>;
  onArchiveMaterial?: (materialId: string) => Promise<void>;
  isSavingDetails?: boolean;
  isSavingState?: boolean;
  isActionLoading?: boolean;
  variant?: "sidebar" | "sheet";
}

function statusTone(value: string) {
  switch (value) {
    case "approved":
    case "indexed":
      return "bg-status-success-bg text-status-success-fg border-status-success-border";
    case "pending_review":
    case "indexing":
    case "queued":
      return "bg-status-warning-bg text-status-warning-fg border-status-warning-border";
    case "rejected":
    case "failed":
      return "bg-status-error-bg text-status-error-fg border-status-error-border";
    case "archived":
      return "bg-ui-surface-subtle text-ui-fg-muted border-ui-border";
    default:
      return "bg-ui-surface-subtle text-ui-fg-muted border-ui-border";
  }
}

function badgeTone(value: string) {
  return statusTone(value);
}

function visibilityIcon(visibility: KnowledgeMaterialVisibility) {
  switch (visibility) {
    case "private_owner":
      return <EyeOff className="h-3.5 w-3.5" />;
    default:
      return <Eye className="h-3.5 w-3.5" />;
  }
}

function formatStatusLabel(value: string) {
  return value.replace(/_/g, " ");
}

function formatDate(value: number) {
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sectionLabel(text: string) {
  return (
    <p className="text-[10px] font-black uppercase tracking-[0.22em] text-ui-fg-muted">
      {text}
    </p>
  );
}

function DetailPlaceholder({ onClose }: { onClose?: () => void }) {
  return (
    <div className="space-y-6 rounded-2xl border border-dashed border-ui-border bg-ui-surface-subtle p-5 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-ui-surface text-ui-fg-muted shadow-sm ring-1 ring-ui-accent-fg">
        <BookOpenText className="h-7 w-7" />
      </div>
      <div className="space-y-1">
        <h3 className="font-[family-name:var(--melo-font-ui)] text-lg font-black tracking-tight text-ui-fg">
          Select a material
        </h3>
        <p className="text-[13px] font-medium leading-relaxed text-ui-fg-muted">
          Choose a library item to inspect ownership, labels, state, and audit history.
        </p>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-2 rounded-lg border border-ui-border bg-ui-surface px-3 py-2 text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg-muted transition-colors hover:border-ui-border hover:text-ui-fg"
        >
          Close
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function InfoRow({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-ui-accent-fg last:border-0">
      <div className="flex items-center gap-2">
        <div className="text-ui-fg-muted opacity-60">{icon}</div>
        <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">{label}</span>
      </div>
      <span className="text-[10px] font-bold text-ui-fg">{value}</span>
    </div>
  );
}

export function KnowledgeMaterialDetailPanel({
  detail,
  subjects,
  topics,
  levelOptions,
  onClose,
  onSaveDetails,
  onCreateTopic,
  onSaveState,
  onArchiveMaterial,
  isSavingDetails = false,
  isSavingState = false,
  isActionLoading = false,
  variant = "sidebar",
}: KnowledgeMaterialDetailPanelProps) {
  const material = detail?.material ?? null;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [level, setLevel] = useState("");
  const [topicLabel, setTopicLabel] = useState("");
  const [topicId, setTopicId] = useState("");
  const [visibility, setVisibility] = useState<KnowledgeMaterialVisibility>("staff_shared");
  const [reviewStatus, setReviewStatus] = useState<KnowledgeMaterialReviewStatus>("draft");
  const [showFullText, setShowFullText] = useState(false);

  useEffect(() => {
    if (!material) {
      return;
    }

    setTitle(material.title);
    setDescription(material.description ?? "");
    setSubjectId(material.subjectId);
    setLevel(material.level);
    setTopicLabel(material.topicLabel);
    setTopicId(material.topicId ?? "");
    setVisibility(material.visibility);
    setReviewStatus(material.reviewStatus);
  }, [material]);

  const sourceProof = detail?.material.sourceProof ?? null;
  const auditEvents = detail?.auditEvents ?? [];
  const auditCount = auditEvents.length;

  const handleReview = async (status: KnowledgeMaterialReviewStatus) => {
    if (!material) return;
    try {
      await onSaveState({
        materialId: material._id,
        reviewStatus: status,
      });
      setReviewStatus(status);
    } catch {
      // Parent toast handles the error.
    }
  };

  const handleVisibility = async (v: KnowledgeMaterialVisibility) => {
    if (!material) return;
    try {
      await onSaveState({
        materialId: material._id,
        visibility: v,
      });
      setVisibility(v);
    } catch {
      // Parent toast handles the error.
    }
  };

  const handleArchive = async () => {
    if (!material || !onArchiveMaterial || material.reviewStatus === "archived") return;
    if (!window.confirm("Archive this material? It will be hidden from staff and student library views.")) return;

    try {
      await onArchiveMaterial(material._id);
      onClose?.();
    } catch {
      // Parent toast handles the error.
    }
  };

  const handleRestore = async () => {
    if (!material) return;
    const latestArchiveEvent = [...auditEvents]
      .filter((event) => event.eventType === "archived")
      .sort((left, right) => right.createdAt - left.createdAt)[0];
    const restoredVisibility = latestArchiveEvent?.beforeVisibility ?? "staff_shared";
    const restoredReviewStatus = latestArchiveEvent?.beforeReviewStatus ?? "pending_review";

    try {
      await onSaveState({
        materialId: material._id,
        reviewStatus: restoredReviewStatus,
        visibility: restoredVisibility,
      });
      setReviewStatus(restoredReviewStatus);
      setVisibility(restoredVisibility);
    } catch {
      // Parent toast handles the error.
    }
  };

  if (!material) {
    return <DetailPlaceholder onClose={onClose} />;
  }

  return (
    <div className="space-y-6 pb-12">
      {variant === "sidebar" && (
        <div className="flex items-start justify-between gap-4 border-b border-ui-border pb-3">
          <div className="space-y-0.5">
            <p className="text-[9px] font-black uppercase tracking-[0.22em] text-ui-fg-muted">
              Academic Engine
            </p>
            <h2 className="font-[family-name:var(--melo-font-ui)] text-lg font-black tracking-tight text-ui-fg">
              Material Inspector
            </h2>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-ui-fg-muted transition-colors hover:bg-ui-surface-subtle hover:text-ui-fg"
            >
              <XCircle className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Content & Source Access */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-1.5 rounded-full bg-ui-accent" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">Content Access</h2>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {material.reviewStatus === "archived" ? (
            <div className="col-span-2 rounded-xl border border-ui-border bg-ui-surface-subtle px-3 py-4 text-[10px] font-bold uppercase tracking-widest text-ui-fg-muted">
              Archived materials are hidden from library access. Restore this record to reopen source links.
            </div>
          ) : (
            <>
              {sourceProof?.originalFileUrl && (
                <a
                  href={sourceProof.originalFileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5 text-[10px] font-black uppercase tracking-widest text-ui-fg shadow-sm transition-all hover:bg-ui-surface-subtle hover:shadow-md"
                >
                  <FileText className="h-4 w-4 text-status-info-fg" />
                  Open Source
                </a>
              )}
              {material.externalUrl && (
                <a
                  href={material.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5 text-[10px] font-black uppercase tracking-widest text-ui-fg shadow-sm transition-all hover:bg-ui-surface-subtle hover:shadow-md"
                >
                  <Link2 className="h-4 w-4 text-blue-500" />
                  External Link
                </a>
              )}
              {!sourceProof?.originalFileUrl && !material.externalUrl && (
                <div className="col-span-2 flex items-center justify-center gap-2 rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle px-3 py-4 text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest">
                  No external source linked
                </div>
              )}
            </>
          )}
        </div>

        {sourceProof?.extractedTextPreview && (
          <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">Extracted Preview</span>
              <span className="text-[8px] font-bold text-ui-fg-muted uppercase">{sourceProof.extractedTextChunkCount} Chunks</span>
            </div>
            <div className="relative group">
              <div className="max-h-[160px] overflow-y-auto text-[11px] font-medium leading-relaxed text-ui-fg-muted custom-scrollbar pr-1">
                {sourceProof.extractedTextPreview}
                <div className="h-8 w-full bg-gradient-to-t from-ui-border to-transparent sticky bottom-0 pointer-events-none" />
              </div>
              <p 
                onClick={() => setShowFullText(true)}
                className="mt-2 text-[10px] font-bold text-status-info-fg cursor-pointer hover:underline"
              >
                View full extracted record →
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Full Text Overlay - Portaled to Body to avoid clipping */}
      {showFullText && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-[color:var(--melo-scrim)] backdrop-blur-md p-4 animate-in fade-in duration-300">
          <div 
            className="fixed inset-0" 
            onClick={() => setShowFullText(false)} 
          />
          <div className="relative w-full max-w-2xl flex flex-col max-h-[85vh] rounded-2xl border border-ui-border bg-ui-surface shadow-[0_32px_64px_-12px_rgba(0,0,0,0.2)] animate-in zoom-in-95 duration-300">
            <div className="flex items-center justify-between border-b border-ui-border p-5">
              <div className="space-y-0.5">
                <p className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">Stored material</p>
                <h3 className="font-[family-name:var(--melo-font-ui)] text-base font-black tracking-tight text-ui-fg truncate max-w-[400px]">
                  {material.title}
                </h3>
              </div>
              <button 
                onClick={() => setShowFullText(false)}
                className="rounded-full p-2 text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-8 knowledge-scrollbar">
              <div className="space-y-6">
                <div className="space-y-3">
                  <p className="text-[10px] font-black uppercase tracking-widest text-ui-fg-muted">Full Extracted Text</p>
                  <div className="whitespace-pre-wrap text-[14px] font-medium leading-relaxed text-ui-fg selection:bg-status-info-bg font-sans">
                    {detail?.material.searchText || "No extracted text found."}
                  </div>
                </div>
                
                {sourceProof?.originalFileNotice && (
                  <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-status-warning-fg mb-1.5">Processing Note</p>
                    <p className="text-[12px] font-bold text-status-warning-fg leading-relaxed">
                      {sourceProof.originalFileNotice}
                    </p>
                  </div>
                )}
              </div>
            </div>
            <div className="border-t border-ui-border p-5 flex justify-end">
              <button
                onClick={() => setShowFullText(false)}
                className="h-10 px-6 rounded-xl bg-ui-accent text-ui-accent-contrast text-[11px] font-black uppercase tracking-widest hover:bg-ui-accent transition-shadow hover:shadow-lg hover:shadow-black/20 active:scale-95 transition-all"
              >
                Close Record
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Primary Identity Info */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Database className="h-3.5 w-3.5 text-ui-fg-muted" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">Material attributes</h2>
        </div>
        <div className="rounded-xl border border-ui-border bg-ui-surface p-4 shadow-sm">
          <div className="space-y-3">
            <div>
              <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted block mb-0.5">Title</span>
              <p className="text-sm font-black leading-tight text-ui-fg">{material.title}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted block mb-0.5">Subject</span>
                <p className="text-[11px] font-bold text-ui-fg">{material.subjectName}</p>
              </div>
              <div>
                <span className="text-[9px] font-black uppercase tracking-widest text-ui-fg-muted block mb-0.5">Level</span>
                <p className="text-[11px] font-bold text-ui-fg">{material.level}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Review Action */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Shield className="h-3.5 w-3.5 text-ui-fg-muted" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">Verification</h2>
        </div>
        
        <div className="flex items-center justify-between gap-3 rounded-xl border border-ui-border bg-ui-surface-subtle p-2.5">
          <div className="flex gap-2">
            <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${badgeTone(material.reviewStatus)}`}>
              {material.reviewStatus.replace(/_/g, " ")}
            </span>
            <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${badgeTone(material.processingStatus)}`}>
              {material.processingStatus.replace(/_/g, " ")}
            </span>
          </div>
          <div className="flex gap-1">
            <button
              onClick={() => handleReview("approved")}
              disabled={isActionLoading || material.reviewStatus === "approved"}
              className="h-7 items-center rounded-lg bg-ui-accent px-3 text-[9px] font-black uppercase tracking-widest text-ui-accent-contrast transition hover:bg-ui-accent disabled:opacity-30"
            >
              Approve
            </button>
            <button
              onClick={() => handleReview("rejected")}
              disabled={isActionLoading || material.reviewStatus === "rejected"}
              className="h-7 items-center rounded-lg border border-status-error-border bg-ui-surface px-3 text-[9px] font-black uppercase tracking-widest text-status-error-fg transition hover:bg-status-error-bg disabled:opacity-30"
            >
              Reject
            </button>
          </div>
        </div>
      </section>

      {/* Deployment */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Database className="h-3.5 w-3.5 text-ui-fg-muted" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">Deployment scope</h2>
        </div>
        
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-ui-border bg-ui-surface p-1.5">
          {(["private_owner", "staff_shared", "class_scoped", "student_approved"] as const).map((v) => (
            <button
              key={v}
              onClick={() => handleVisibility(v)}
              disabled={isActionLoading || material.visibility === v}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 transition-all ${
                material.visibility === v
                  ? "bg-ui-accent text-ui-accent-contrast shadow-sm"
                  : "bg-ui-surface text-ui-fg-muted hover:bg-ui-surface-subtle"
              }`}
            >
              {visibilityIcon(v)}
              <span className="text-[9px] font-black uppercase tracking-tight">
                {v.split("_")[0]}
              </span>
              {material.visibility === v && <CheckCircle2 className="h-3 w-3 ml-auto text-status-success-fg" />}
            </button>
          ))}
        </div>
      </section>

      {/* Metadata */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Database className="h-3.5 w-3.5 text-ui-fg-muted" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">System attributes</h2>
        </div>
        <div className="space-y-0 rounded-xl border border-ui-border bg-ui-surface px-3 py-1 shadow-sm">
          <InfoRow label="Owner" value={`${material.ownerName} (${material.ownerRole})`} icon={<BadgeCheck className="h-3.5 w-3.5" />} />
          <InfoRow label="Search index" value={`${material.chunkCount} chunks • ${material.searchStatus}`} icon={<Database className="h-3.5 w-3.5" />} />
          <InfoRow label="Modified" value={formatDate(material.updatedAt)} icon={<CalendarClock className="h-3.5 w-3.5" />} />
          <InfoRow label="Storage" value={material.storageId ? "Linked" : "Local"} icon={<Link2 className="h-3.5 w-3.5" />} />
        </div>
      </section>

      {/* Timeline */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Clock3 className="h-3.5 w-3.5 text-ui-fg-muted" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-ui-fg">Audit log</h2>
        </div>

        <div className="relative space-y-4 pl-3 before:absolute before:left-0 before:top-2 before:h-[calc(100%-8px)] before:w-px before:bg-ui-surface-subtle">
          {auditEvents.length > 0 ? (
            auditEvents.slice(0, 5).map((event) => (
              <div key={event._id} className="relative group">
                <div className="absolute -left-[13px] top-1.5 h-1.5 w-1.5 rounded-full border-2 border-ui-border bg-ui-surface-subtle group-first:bg-status-info-border" />
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[8px] font-black uppercase tracking-widest text-ui-fg-muted">
                      {event.actorName} • {formatDate(event.createdAt)}
                    </p>
                    <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded-full border ${statusTone(event.eventType)}`}>
                      {event.eventType}
                    </span>
                  </div>
                  <p className="text-[11px] font-bold leading-tight text-ui-fg">
                    {event.changeSummary}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <p className="text-[10px] font-medium text-ui-fg-muted italic">No events recorded.</p>
          )}
        </div>
      </section>

      {/* Destructive */}
      <div className="pt-4 border-t border-ui-border">
        {material.reviewStatus === "archived" ? (
          <button
            onClick={handleRestore}
            disabled={isActionLoading || isSavingState}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-status-success-border bg-status-success-bg px-4 text-[9px] font-black uppercase tracking-widest text-status-success-fg transition hover:bg-status-success-bg disabled:opacity-30"
          >
            <Archive className="h-3 w-3" />
            Restore Record
          </button>
        ) : (
          <button
            onClick={handleArchive}
            disabled={isActionLoading || isSavingState}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-status-error-border bg-status-error-bg px-4 text-[9px] font-black uppercase tracking-widest text-status-error-fg transition hover:bg-status-error-bg disabled:opacity-30"
          >
            <Trash2 className="h-3 w-3" />
            Archive Record
          </button>
        )}
      </div>
    </div>
  );
}
