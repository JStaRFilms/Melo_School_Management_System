"use client";

import { useState, type ReactNode } from "react";
import { usePaginatedQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionArgs } from "convex/server";
import { ChevronRight, Search } from "lucide-react";
import { workspaceInputClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import { LifecycleLoadMore } from "@/components/lifecycle/LifecycleHistory";
import { personInitials } from "./studentEditorStyles";
import type { ClassSummary } from "./types";

type Status = FunctionArgs<
  typeof api.functions.academic.studentEnrollment.listStudentEnrollmentDirectory
>["status"];

const STATUS_OPTIONS: Array<{ value: Status; label: string }> = [
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "graduated", label: "Graduated" },
  { value: "transferred_out", label: "Transferred out" },
];

export function StudentEnrollmentDirectory({
  schoolId,
  status,
  onStatusChange,
  selectedStudentId,
  onSelect,
  classes,
  action,
  context,
}: {
  schoolId: Id<"schools">;
  status: Status;
  onStatusChange: (status: Status) => void;
  selectedStudentId: string | null;
  onSelect: (studentId: string, trigger: HTMLButtonElement) => void;
  classes?: ClassSummary[];
  action?: ReactNode;
  /** The class and session the editor was opened from, when known. */
  context?: string;
}) {
  const [search, setSearch] = useState("");
  const directory = usePaginatedQuery(
    api.functions.academic.studentEnrollment.listStudentEnrollmentDirectory,
    { schoolId, status },
    { initialNumItems: 25 },
  );

  const query = search.trim().toLowerCase();
  const rows = directory.results.filter((row) =>
    `${row.studentName} ${row.admissionNumber}`.toLowerCase().includes(query),
  );
  const classNames = new Map(classes?.map(item => [item._id, item.name]));

  return (
    <section aria-label="Student directory" className="min-w-0 overflow-hidden rounded-xl border border-ui-border bg-ui-surface">
      <div className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-extrabold leading-tight tracking-[-.04em] text-ui-fg">Student directory</h2>
          {action}
        </div>
        {context && <p className="text-xs font-semibold text-ui-fg-muted">{context}</p>}
        <label className="block space-y-1">
          <span className="block text-xs font-extrabold text-ui-fg">Find a student</span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              className={`${workspaceInputClass} pl-9`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or admission number"
            />
          </div>
        </label>
        <label className="block space-y-1">
          <span className="block text-xs font-extrabold text-ui-fg">Enrollment status</span>
          <select
            className={workspaceInputClass}
            value={status}
            onChange={(e) => {
              const next = STATUS_OPTIONS.find((o) => o.value === e.target.value);
              if (next) onStatusChange(next.value);
            }}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {directory.status === "LoadingFirstPage" ? (
        <p role="status" className="border-t border-ui-border px-4 py-4 text-center text-xs font-medium text-ui-fg-muted">
          Loading students…
        </p>
      ) : rows.length === 0 ? (
        <p className="border-t border-ui-border px-4 py-6 text-center text-xs font-medium text-ui-fg-muted">
          No students match this search in the loaded records.
          {directory.status !== "Exhausted" ? " Load more to keep searching." : ""}
        </p>
      ) : (
        <ul className="divide-y divide-ui-border border-t border-ui-border">
          {rows.map((row) => {
            const isSelected = row.studentId === selectedStudentId;
            const className = classNames.get(row.classId);
            return (
              <li key={row.studentId}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={(event) => onSelect(row.studentId, event.currentTarget)}
                  className={`flex min-h-14 w-full items-center gap-3 border-l-[3px] px-3 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${
                    isSelected
                      ? "border-l-ui-accent-fg bg-[color:var(--melo-nav-selected)]"
                      : "border-transparent hover:bg-ui-surface-subtle"
                  }`}
                >
                  <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-[color:var(--melo-nav-selected)] text-[11px] font-extrabold text-ui-fg">
                    {personInitials(row.studentName)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ui-fg [overflow-wrap:anywhere]">{row.studentName}</span>
                    <span className="mt-0.5 block text-[11px] text-ui-fg-muted">
                      {[row.admissionNumber, className].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {isSelected && <ChevronRight className="h-4 w-4 shrink-0 text-ui-accent-fg" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {directory.status !== "Exhausted" && (
        <div className="flex justify-center border-t border-ui-border p-2">
          <LifecycleLoadMore
            status={directory.status}
            loadMore={directory.loadMore}
            label="Load more students"
          />
        </div>
      )}
    </section>
  );
}
