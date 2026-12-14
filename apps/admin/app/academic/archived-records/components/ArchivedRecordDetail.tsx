"use client";

import { History, CornerDownRight, X } from "lucide-react";
import { useAuth } from "@/AuthProvider";
import type { Id } from "@school/convex/_generated/dataModel";
import { StaffLifecyclePanel } from "../../../admin/components/StaffLifecyclePanel";
import { StudentEnrollmentHistory } from "../../students/components/StudentLifecyclePanel";
import { AdminSurface } from "@/components/ui/AdminSurface";
import type { ArchivedRecordItem } from "./types";

interface ArchivedRecordDetailProps {
  record: ArchivedRecordItem;
  onRestore: () => void;
  onClose: () => void;
  isRestoring: boolean;
  variant?: "default" | "sheet";
}

function formatDateTime(timestamp: number) {
  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

export function ArchivedRecordDetail({
  record,
  onRestore,
  onClose,
  isRestoring,
  variant = "default",
}: ArchivedRecordDetailProps) {
  const { workspaceAccess } = useAuth();
  const schoolId =
    workspaceAccess?.state === "ready"
      ? (workspaceAccess.branch.schoolId as Id<"schools">)
      : undefined;
  const isSheet = variant === "sheet";
  const restoreLabel = record.type === "knowledgeMaterial" ? "Restore in Knowledge Library" : "Restore Record";
  const restoreHelp = record.type === "knowledgeMaterial"
    ? "Knowledge material restore is handled from the Knowledge Library so review status and visibility can be chosen deliberately."
    : "Restore removes the archive restriction. It does not re-enroll a student or rehire a staff member.";

  return (
    <div className={`space-y-6 ${!isSheet ? "animate-in slide-in-from-right-4 duration-300" : ""}`}>
      {!isSheet && (
        <div className="flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-status-info-fg">
              Record Protocol
            </p>
            <h3 className="text-sm font-bold text-ui-fg tracking-tight">
              Archived {record.typeLabel}
            </h3>
          </div>
          <button 
            onClick={onClose}
            className="h-8 w-8 rounded-full flex items-center justify-center hover:bg-ui-surface-subtle transition-colors"
          >
            <X size={16} className="text-ui-fg-muted" />
          </button>
        </div>
      )}

      <AdminSurface intensity="low" className={`${isSheet ? "border-0 shadow-none ring-0 bg-ui-surface-subtle" : "p-5"} space-y-4 rounded-2xl`}>
        <div className={isSheet ? "p-0" : ""}>
          <h4 className="text-lg font-bold text-ui-fg leading-tight">{record.name}</h4>
          <p className="text-xs font-medium text-ui-fg-muted mt-0.5 uppercase tracking-wider">{record.subtitle}</p>
        </div>
        
        <div className="grid grid-cols-2 gap-3 pt-2">
          <div className="space-y-1">
            <p className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest">Archived On</p>
            <p className="text-xs font-bold text-ui-fg">{formatDateTime(record.archivedAt)}</p>
          </div>
          <div className="space-y-1">
            <p className="text-[9px] font-bold text-ui-fg-muted uppercase tracking-widest">By</p>
            <p className="text-xs font-bold text-ui-fg">{record.archivedByName ?? "System"}</p>
          </div>
        </div>
      </AdminSurface>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest px-1">
            <History size={10} />
            Context Note
          </div>
          <p className="text-xs font-medium text-ui-fg-muted leading-relaxed bg-ui-surface-subtle p-4 rounded-2xl border border-ui-border">
            {record.statusNote}
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[10px] font-bold text-ui-fg-muted uppercase tracking-widest px-1">
            <CornerDownRight size={10} />
            Details
          </div>
          <div className="space-y-2 px-1">
            {record.detailFields.map((field, idx) => (
              <div key={idx} className="flex justify-between items-center py-2.5 border-b border-ui-border last:border-0">
                <span className="text-[10px] font-bold text-ui-fg-muted uppercase tracking-wider">{field.label}</span>
                <span className="text-xs font-bold text-ui-fg">{field.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {record.type === "student" && (
        <StudentEnrollmentHistory
          studentId={record.recordId as Id<"students">}
          inactive={
            record.detailFields.find((field) => field.label === "Enrollment status")
              ?.value !== "active"
          }
        />
      )}
      {schoolId &&
        (record.type === "teacher" ||
          record.type === "admin" ||
          record.type === "staff") && (
          <StaffLifecyclePanel
            key={record.recordId}
            schoolId={schoolId}
            userId={record.recordId as Id<"users">}
          />
        )}

      <div className="pt-4">
        <button
          onClick={onRestore}
          disabled={isRestoring}
          className="w-full h-12 rounded-2xl bg-ui-accent text-ui-accent-contrast text-sm font-bold shadow-lg shadow-[color:var(--melo-border)] hover:brightness-95 transition-all disabled:opacity-50 ring-offset-2 focus:ring-2 focus:ring-ui-accent-fg"
        >
          {isRestoring ? "Restoring..." : restoreLabel}
        </button>
        <p className="mt-3 text-[10px] text-center text-ui-fg-muted font-medium px-4">
          {restoreHelp}
        </p>
      </div>
    </div>
  );
}
