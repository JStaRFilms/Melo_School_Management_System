"use client";

import { PencilLine, UserPlus } from "lucide-react";

interface AdminMobileRosterActionsProps {
  selectedStudentName: string | null;
  onAddStudent: () => void;
  onEditProfile: () => void;
}

export function AdminMobileRosterActions({
  selectedStudentName,
  onAddStudent,
  onEditProfile,
}: AdminMobileRosterActionsProps) {
  return (
    <section className="rounded-2xl border border-ui-border bg-ui-surface p-4 shadow-sm md:hidden">
      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-ui-fg-muted">
        Roster Tools
      </p>
      <p className="mt-1 text-sm text-ui-fg-muted">
        Add a new student or jump straight into the selected student&apos;s full
        profile without leaving the subject workflow.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onAddStudent}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-ui-accent px-4 text-sm font-bold text-ui-accent-contrast shadow-lg shadow-[color:var(--melo-border)]"
        >
          <UserPlus className="h-4 w-4 text-ui-accent-contrast" />
          Add Student
        </button>
        <button
          type="button"
          onClick={onEditProfile}
          disabled={!selectedStudentName}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-ui-border bg-ui-surface px-4 text-sm font-semibold text-ui-fg disabled:cursor-not-allowed disabled:border-ui-border disabled:bg-ui-surface-subtle disabled:text-ui-fg-muted"
        >
          <PencilLine className="h-4 w-4 text-ui-fg-muted" />
          {selectedStudentName ? "Edit Profile" : "Select Student"}
        </button>
      </div>
      <p className="mt-3 text-xs text-ui-fg-muted">
        {selectedStudentName
          ? `Ready to edit ${selectedStudentName}.`
          : "Pick a student from the list below to edit the full profile."}
      </p>
    </section>
  );
}
