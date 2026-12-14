"use client";

import { ClassCard } from "./ClassCard";
import { Plus, LayoutGrid } from "lucide-react";

type ClassSummary = {
  _id: string;
  name: string;
  level: string;
  gradeName?: string;
  classLabel?: string;
  formTeacherId?: string;
  formTeacherName?: string;
  subjectNames: string[];
  studentCount: number;
  createdAt: number;
};

interface ClassSectionProps {
  title: string;
  level: string;
  accent: string;
  accentClass: string;
  classes: ClassSummary[];
  selectedClassId: string | null;
  onSelect: (id: string) => void;
  onArchive: (id: string) => void;
  onRequestCreate: (level: string) => void;
}

export function ClassSection({
  title,
  level,
  accent,
  accentClass,
  classes,
  selectedClassId,
  onSelect,
  onArchive,
  onRequestCreate,
}: ClassSectionProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-ui-border pb-2">
        <div className="flex items-center gap-2">
          <div className={`flex h-6 w-6 items-center justify-center rounded text-[10px] font-bold ${accentClass}`}>
            {accent}
          </div>
          <h3 className="text-base font-extrabold tracking-tight text-ui-fg">
            {title}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => onRequestCreate(level)}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ui-surface-subtle border border-ui-border text-[10px] font-bold tracking-wider text-ui-fg-muted hover:bg-ui-surface-subtle hover:text-ui-fg transition-colors cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          Quick Add
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {classes.map((classDoc) => (
          <div key={classDoc._id} id={`class-${classDoc._id}`}>
            <ClassCard
              classDoc={classDoc}
              isSelected={selectedClassId === classDoc._id}
              onSelect={() => onSelect(classDoc._id)}
              onArchive={() => onArchive(classDoc._id)}
            />
          </div>
        ))}

        {classes.length === 0 && (
          <div 
            onClick={() => onRequestCreate(level)}
            className="sm:col-span-2 group min-h-[90px] flex flex-col items-center justify-center rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle p-6 text-center cursor-pointer hover:border-brand-primary/50 hover:bg-ui-surface-subtle transition-colors"
          >
             <div className="rounded-xl bg-ui-surface p-2.5 text-ui-fg-muted shadow-2xs ring-1 ring-ui-accent-fg group-hover:text-brand-primary group-hover:scale-105 transition-all">
                <LayoutGrid className="h-5 w-5" />
            </div>
            <p className="mt-2.5 text-[10px] font-bold text-ui-fg-muted uppercase tracking-[0.15em] group-hover:text-ui-fg-muted">
               No {title} records &bull; Click to create
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

