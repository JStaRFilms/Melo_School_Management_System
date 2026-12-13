"use client";

import {
  Archive,
  BadgeCheck,
  Clock3,
  Eye,
  EyeOff,
  FileText,
  Search,
  ShieldAlert,
} from "lucide-react";

import { AdminSurface } from "@/components/ui/AdminSurface";

import type { KnowledgeLibraryMaterialListItem } from "./types";

interface KnowledgeMaterialCardProps {
  material: KnowledgeLibraryMaterialListItem;
  isSelected?: boolean;
  onSelect: () => void;
}

function badgeTone(value: string) {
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

function visibilityIcon(visibility: KnowledgeLibraryMaterialListItem["visibility"]) {
  return visibility === "private_owner" ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />;
}

export function KnowledgeMaterialCard({ material, isSelected, onSelect }: KnowledgeMaterialCardProps) {
  const updatedLabel = new Date(material.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

  return (
    <div
      id={`knowledge-material-${material._id}`}
      className={`group relative flex cursor-pointer items-center gap-4 rounded-xl border p-3 transition-all duration-300 ${
        isSelected 
          ? "border-ui-accent-fg bg-ui-surface shadow-xl shadow-black/5 ring-1 ring-ui-accent-fg"
          : "border-ui-border bg-ui-surface hover:border-ui-border hover:bg-ui-surface hover:shadow-md"
      }`}
      onClick={onSelect}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ui-surface-subtle text-ui-fg-muted transition-colors group-hover:bg-ui-surface-subtle group-hover:text-ui-fg-muted">
        <FileText className="h-5 w-5" />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate font-[family-name:var(--melo-font-ui)] text-sm font-black tracking-tight text-ui-fg">
            {material.title}
          </h3>
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${badgeTone(material.reviewStatus)}`}>
            {material.reviewStatus.replace(/_/g, " ")}
          </span>
        </div>
        <div className="flex items-center gap-3 overflow-hidden text-[11px] font-bold text-ui-fg-muted uppercase tracking-tight">
          <span className="truncate">{material.subjectName} • {material.level}</span>
          <span className="hidden sm:inline-flex items-center gap-1 shrink-0">
            <BadgeCheck className="h-3 w-3" />
            {material.ownerName}
          </span>
        </div>
      </div>

      <div className="hidden md:flex shrink-0 flex-col items-end gap-1.5 text-right">
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${badgeTone(material.processingStatus)}`}>
            {material.processingStatus.replace(/_/g, " ")}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-ui-border bg-ui-surface px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-ui-fg-muted">
            {visibilityIcon(material.visibility)}
            {material.visibility.replace(/_/g, " ")}
          </span>
        </div>
        <p className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest">
          {updatedLabel}
        </p>
      </div>
    </div>
  );
}
