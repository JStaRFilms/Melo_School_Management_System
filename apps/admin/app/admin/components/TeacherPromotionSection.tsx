"use client";

import type { Id } from "@school/convex/_generated/dataModel";

import { AdminSurface } from "@/components/ui/AdminSurface";
import { getUserFacingErrorMessage } from "@school/shared";
import { useMutation } from "convex/react";
import { ArrowRightLeft,Loader2,Sparkles } from "lucide-react";
import { useState } from "react";

interface TeacherRecord {
  _id: string;
  name: string;
  email: string;
}

interface TeacherPromotionSectionProps {
  schoolId: Id<"schools">;
  teachers: TeacherRecord[];
  onSuccess: (message: string) => void;
  onError: (title: string, message: string) => void;
}

export function TeacherPromotionSection({
  schoolId,
  teachers,
  onSuccess,
  onError,
}: TeacherPromotionSectionProps) {
  const promoteTeacherToAdmin = useMutation(
    "functions/academic/adminLeadership:promoteTeacherToAdmin" as never
  );

  const [selectedTeacherId, setSelectedTeacherId] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const submitPromoteTeacher = async () => {
    if (!selectedTeacherId) {
      return;
    }

    setIsBusy(true);

    try {
      await promoteTeacherToAdmin({ schoolId, teacherId: selectedTeacherId } as never);
      setSelectedTeacherId("");
      onSuccess("School admin access granted. Teaching credentials are unchanged.");
    } catch (error) {
      onError("Could not grant access", getUserFacingErrorMessage(error, "We could not promote that teacher right now."));
    } finally {
      setIsBusy(false);
    }
  };


  return (
    <AdminSurface intensity="low" rounded="lg" className="p-4 ring-1 ring-ui-border">
      <div className="mb-4 flex items-start justify-between gap-4 border-b border-ui-border pb-2.5">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold tracking-tight text-ui-fg">
            Promote Teacher
          </h2>
        </div>
        <div className="rounded-lg bg-ui-surface p-1.5 text-ui-fg-muted shadow-sm ring-1 ring-ui-border">
          <Sparkles className="h-3.5 w-3.5" />
        </div>
      </div>

      <div className="space-y-4">
        <div className="space-y-1">
          <label className="text-[9px] font-bold uppercase tracking-[0.2em] text-ui-fg-muted pl-1">
            Select Teacher
          </label>
          <div className="relative">
            <select
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(e.target.value)}
              className="h-9 w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-xs font-bold text-ui-fg outline-none transition-all focus:border-ui-accent-fg focus:ring-4 focus:ring-ui-border appearance-none cursor-pointer"
              style={{
                backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2394a3b8'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'%3E%3C/path%3E%3C/svg%3E")`,
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'right 0.75rem center',
                backgroundSize: '1rem'
              }}
            >
              <option value="">Choose teacher...</option>
              {teachers.map((t) => (
                <option key={t._id} value={t._id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          disabled={!selectedTeacherId || isBusy}
          onClick={() => void submitPromoteTeacher()}
          className="group relative inline-flex h-9 w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-status-success-bg px-6 text-[10px] font-bold uppercase tracking-[0.2em] text-status-success-fg transition-all hover:bg-status-success-bg hover:shadow-xl hover:shadow-emerald-600/20 disabled:opacity-50"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowRightLeft className="h-3.5 w-3.5 opacity-60 transition-opacity" />
          )}
          {isBusy ? "Processing..." : "Promote to Admin"}
        </button>
      </div>
    </AdminSurface>
  );
}
