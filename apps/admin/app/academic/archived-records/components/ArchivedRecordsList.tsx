"use client";

import { ArrowRight, FolderSearch, Clock, User, Info } from "lucide-react";
import type { ArchivedRecordItem } from "./types";

interface ArchivedRecordsListProps {
  records: ArchivedRecordItem[];
  onSelectRecord: (record: ArchivedRecordItem) => void;
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("en-NG", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(timestamp));
}

function chipClasses(recordType: ArchivedRecordItem["type"]) {
  const base = "inline-flex items-center rounded-lg px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ring-1 ring-inset";
  const typeClasses: Record<ArchivedRecordItem["type"], string> = {
    admin: `${base} bg-status-info-bg text-status-info-fg ring-status-info-border`,
    class: `${base} bg-status-success-bg text-status-success-fg ring-status-success-border`,
    subject: `${base} bg-status-warning-bg text-status-warning-fg ring-status-warning-border`,
    teacher: `${base} bg-ui-surface-subtle text-ui-fg ring-ui-border`,
    staff: `${base} bg-ui-surface-subtle text-ui-fg ring-ui-border`,
    student: `${base} bg-[color:var(--melo-nav-selected)] text-ui-accent-fg ring-ui-accent-fg`,
    event: `${base} bg-status-info-bg text-status-info-fg ring-status-info-border`,
    session: `${base} bg-ui-surface-subtle text-ui-fg ring-ui-border`,
    knowledgeMaterial: `${base} bg-status-info-bg text-status-info-fg ring-status-info-border`,
  };
  return typeClasses[recordType] || `${base} bg-ui-surface-subtle text-ui-fg ring-ui-border`;
}

export function ArchivedRecordsList({
  records,
  onSelectRecord,
}: ArchivedRecordsListProps) {
  if (records.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
        <div className="h-16 w-16 rounded-full bg-ui-surface-subtle flex items-center justify-center mb-4 ring-1 ring-ui-border">
          <FolderSearch className="h-8 w-8 text-ui-fg-muted" />
        </div>
        <h3 className="text-sm font-bold text-ui-fg uppercase tracking-tight">No matching records</h3>
        <p className="mt-1.5 text-xs text-ui-fg-muted max-w-[240px] leading-relaxed">
          Adjust your filters or search terms to find historical academic records.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full overflow-x-auto custom-scrollbar">
      {/* Desktop Header */}
      <div className="hidden lg:grid grid-cols-[1fr_120px_140px_140px_1fr_60px] gap-4 px-6 py-4 border-b border-ui-border bg-ui-surface-subtle">
        {["Record", "Type", "Archived", "By", "History", ""].map((h, i) => (
          <span key={i} className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest">
            {h}
          </span>
        ))}
      </div>

      {/* List Body */}
      <div className="divide-y divide-ui-border">
        {records.map((record) => (
          <button
            key={record.id}
            id={"record-" + record.id}
            onClick={() => onSelectRecord(record)}
            className="group w-full grid grid-cols-1 lg:grid-cols-[1fr_120px_140px_140px_1fr_60px] gap-2 lg:gap-4 px-4 lg:px-6 py-4 text-left transition-all hover:bg-[color:var(--melo-nav-selected)]"
          >
            {/* Record Info */}
            <div className="min-w-0 flex flex-col justify-center">
              <span className="truncate text-xs font-bold text-ui-fg group-hover:text-ui-accent-fg transition-colors">
                {record.name}
              </span>
              <span className="truncate text-[10px] text-ui-fg-muted font-medium uppercase tracking-tighter mt-0.5">
                {record.subtitle || "Reference Record"}
              </span>
            </div>

            {/* Type */}
            <div className="flex lg:items-center">
              <span className={chipClasses(record.type)}>
                {record.typeLabel}
              </span>
            </div>

            {/* Date */}
            <div className="flex items-center gap-2 text-[11px] font-bold text-ui-fg-muted">
              <Clock size={12} className="text-ui-fg-muted lg:hidden" />
              <span className="font-mono">{formatDate(record.archivedAt)}</span>
            </div>

            {/* Archived By */}
            <div className="flex items-center gap-2 text-[11px] font-bold text-ui-fg-muted">
              <User size={12} className="text-ui-fg-muted lg:hidden" />
              <span className="truncate">{record.archivedByName || "System"}</span>
            </div>

            {/* History Snapshot */}
            <div className="flex items-center gap-2 lg:block">
              <Info size={12} className="text-ui-fg-muted lg:hidden shrink-0" />
              <p className="text-[11px] text-ui-fg-muted font-medium line-clamp-1 italic">
                {record.linkedHistory}
              </p>
            </div>

            {/* Action Icon */}
            <div className="hidden lg:flex items-center justify-end">
              <div className="h-7 w-7 rounded-full bg-transparent group-hover:bg-ui-surface group-hover:shadow-sm flex items-center justify-center transition-all border border-transparent group-hover:border-ui-border">
                <ArrowRight size={14} className="text-ui-fg-muted group-hover:text-ui-accent-fg" />
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
