"use client";

import dynamic from "next/dynamic";
import type {
  KnowledgeMaterialUploadInput,
  KnowledgeMaterialUploadReadiness,
} from "@school/shared/components/KnowledgeMaterialUploadForm";
import { Search } from "lucide-react";
import { workspaceInputClass } from "@school/ui";
import { cn } from "@/lib/utils";
import type { LevelOption, TeacherLibrarySubject } from "../types";

const KnowledgeMaterialUploadForm = dynamic(
  () =>
    import("@school/shared/components/KnowledgeMaterialUploadForm").then(
      (mod) => mod.KnowledgeMaterialUploadForm,
    ),
  {
    ssr: false,
    loading: () => (
      <div role="status" className="py-6 text-center text-xs font-semibold text-ui-fg-muted">
        Loading upload form...
      </div>
    ),
  },
);

interface LibrarySidebarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  subjectFilter: string;
  onSubjectFilterChange: (value: string) => void;
  levelFilter: string;
  onLevelFilterChange: (value: string) => void;
  subjects: TeacherLibrarySubject[];
  levelOptions: LevelOption[];
  subjectsReady: TeacherLibrarySubject[];
  canUpload: boolean;
  uploadReadiness: KnowledgeMaterialUploadReadiness;
  checkDuplicate: (sha256: string) => Promise<boolean>;
  onUpload: (data: KnowledgeMaterialUploadInput) => Promise<void>;
  isUploading: boolean;
  isAdmin: boolean;
  view?: "all" | "filters" | "upload";
}

export function LibrarySidebar({
  searchQuery,
  onSearchChange,
  subjectFilter,
  onSubjectFilterChange,
  levelFilter,
  onLevelFilterChange,
  subjects,
  levelOptions,
  subjectsReady,
  canUpload,
  uploadReadiness,
  checkDuplicate,
  onUpload,
  isUploading,
  isAdmin,
  view = "all",
}: LibrarySidebarProps) {
  const showFilters = view === "all" || view === "filters";
  const showUpload = view === "all" || view === "upload";
  const isEmbedded = view !== "all";

  return (
    <aside
      className={cn(
        "custom-scrollbar flex h-full flex-col overflow-y-auto",
        isEmbedded
          ? "border-none bg-transparent"
          : "bg-ui-bg",
      )}
    >
      {showFilters ? (
        <div className={cn(isEmbedded ? "" : "p-5")}>
          {!isEmbedded ? (
            <h2 className="mb-3 text-sm font-bold text-ui-fg">Filter materials</h2>
          ) : null}

          <div
            className={cn(
              "space-y-4",
              isEmbedded
                ? ""
                : "rounded-xl border border-ui-border bg-ui-surface p-4",
            )}
          >
            <div className="relative">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ui-fg-muted" />
              <input
                type="search"
                aria-label="Filter catalogue"
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="Title, topic or subject"
                className={`${workspaceInputClass} pl-9`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="block text-xs font-semibold text-ui-fg-muted">Subject</span>
                <select
                  value={subjectFilter}
                  onChange={(event) => onSubjectFilterChange(event.target.value)}
                  className={workspaceInputClass}
                >
                  <option value="all">All subjects</option>
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>{subject.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="block text-xs font-semibold text-ui-fg-muted">Level</span>
                <select
                  value={levelFilter}
                  onChange={(event) => onLevelFilterChange(event.target.value)}
                  className={workspaceInputClass}
                >
                  <option value="all">All levels</option>
                  {levelOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>
      ) : null}

      {showUpload ? (
        <div className={cn(isEmbedded ? "" : "p-5", showFilters && !isEmbedded && "pt-0")}>
          {!isEmbedded ? (
            <h2 className="mb-3 text-sm font-bold text-ui-fg">Add material</h2>
          ) : null}

          <div
            className={cn(
              isEmbedded
                ? ""
                : "rounded-xl border border-ui-border bg-ui-surface p-4",
            )}
          >
            <div aria-disabled={!canUpload}>
              <KnowledgeMaterialUploadForm
                subjects={subjectsReady}
                levelOptions={levelOptions}
                isAdmin={isAdmin}
                isUploading={isUploading}
                readiness={uploadReadiness}
                checkDuplicate={checkDuplicate}
                onUpload={onUpload}
              />
            </div>
          </div>

        </div>
      ) : null}
    </aside>
  );
}
