"use client";

import { Archive } from "lucide-react";
import { AdminSurface } from "@/components/ui/AdminSurface";
import { Avatar } from "@school/shared";
import type { TeacherRecord } from "@/types";

interface TeacherCardProps {
  teacher: TeacherRecord;
  isSelected?: boolean;
  onSelect: () => void;
  onArchive: () => void;
}

export function TeacherCard({
  teacher,
  isSelected,
  onSelect,
  onArchive,
}: TeacherCardProps) {
  const formattedDate = new Date(teacher.createdAt).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
  });
  const status = teacher.status ?? "active";
  const statusStyles: Record<NonNullable<TeacherRecord["status"]> | "active", string> = {
    active: "bg-status-success-bg border-status-success-border text-status-success-fg",
    inactive: "bg-ui-surface-subtle border-ui-border text-ui-fg-muted",
    onLeave: "bg-status-warning-bg border-status-warning-border text-status-warning-fg",
  };
  const statusLabel = status === "onLeave" ? "On Leave" : status === "inactive" ? "Inactive" : "Active";

  return (
    <AdminSurface
      as="article"
      intensity={isSelected ? "high" : "medium"}
      rounded="lg"
      className={`relative p-3.5 transition-all duration-300 cursor-pointer group ${
        isSelected ? "ring-2 ring-ui-accent-fg shadow-md" : "hover:border-ui-border hover:shadow-md"
      }`}
      onClick={onSelect}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            name={teacher.name}
            density="md"
            fallback=""
            roundedClass="rounded-lg"
            className={`text-xs font-bold transition-colors ${
              isSelected ? "bg-ui-accent text-ui-accent-contrast shadow-sm" : "bg-ui-surface-subtle text-ui-fg-muted group-hover:bg-ui-surface-subtle"
            }`}
          />
          <div className="min-w-0 space-y-0">
            <h4 className="font-display text-sm font-bold tracking-tight text-ui-fg truncate">
              {teacher.name}
            </h4>
            <div className="flex flex-col">
               <p className="text-[11px] font-medium text-ui-fg-muted truncate">
                {teacher.email}
              </p>
              {/* Mobile-only date */}
              <p className="text-[10px] font-bold text-ui-fg-muted sm:hidden mt-0.5">
                Added {formattedDate}
              </p>
            </div>
          </div>
        </div>
        
        {/* Desktop-only date */}
        <div className="hidden shrink-0 text-right sm:block">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
            Added on
          </p>
          <p className="font-display text-[11px] font-bold text-ui-fg-muted">
            {formattedDate}
          </p>
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-3 border-t border-ui-border pt-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted">
            Designation
          </p>
          <div className="mt-0.5 flex flex-wrap gap-1">
            <span className={`inline-flex h-5 items-center px-1.5 rounded-md border text-[9px] font-bold uppercase tracking-widest ${statusStyles[status]}`}>
              {statusLabel}
            </span>
          </div>
        </div>
        
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onArchive();
          }}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-status-error-border bg-ui-surface px-2 text-[10px] font-bold uppercase tracking-widest text-status-error-fg transition-all hover:bg-status-error-bg"
        >
          <Archive className="h-3 w-3 opacity-60" />
          Archive
        </button>
      </div>
    </AdminSurface>
  );
}
