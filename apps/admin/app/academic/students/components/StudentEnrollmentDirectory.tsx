"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import type { FunctionArgs } from "convex/server";
import { Search } from "lucide-react";
import { WorkspacePanel, workspaceInputClass } from "@school/ui";
import { api } from "@school/convex/_generated/api";
import {
  LifecycleLoadMore,
  LifecycleStatusBadge,
} from "@/components/lifecycle/LifecycleHistory";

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
}: {
  schoolId: Id<"schools">;
  status: Status;
  onStatusChange: (status: Status) => void;
  selectedStudentId: string | null;
  onSelect: (studentId: string, trigger: HTMLButtonElement) => void;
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

  return (
    <WorkspacePanel compact title="Students">
      <div className="space-y-3 border-t border-ui-border p-3 sm:p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            Enrollment filter
          </span>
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

        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            Search students
          </span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 mt-0.5 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted"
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
      </div>

      {directory.status === "LoadingFirstPage" ? (
        <p role="status" className="py-4 text-center text-xs font-medium text-ui-fg-muted">
          Loading students...
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle px-4 py-6 text-center">
          <p className="text-xs font-medium text-ui-fg-muted">
            No matching students found in loaded records.
            {directory.status !== "Exhausted" ? " Load more to continue searching." : ""}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-ui-border overflow-hidden rounded-lg border border-ui-border">
          {rows.map((row) => {
            const isSelected = row.studentId === selectedStudentId;
            return (
              <li key={row.studentId}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={(event) => onSelect(row.studentId, event.currentTarget)}
                  className={`flex min-h-12 w-full items-center justify-between gap-3 border-l-2 px-3.5 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${
                    isSelected
                      ? "border-l-ui-accent-fg bg-[color:var(--melo-nav-selected)]"
                      : "border-transparent hover:bg-ui-surface-subtle"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ui-fg [overflow-wrap:anywhere] min-[721px]:truncate">
                      {row.studentName}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-ui-fg-muted">
                      {row.admissionNumber}
                    </p>
                  </div>
                  <LifecycleStatusBadge status={row.status} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {directory.status !== "Exhausted" && (
        <div className="flex justify-center pt-1">
          <LifecycleLoadMore
            status={directory.status}
            loadMore={directory.loadMore}
            label="Load more students"
          />
        </div>
      )}
      </div>
    </WorkspacePanel>
  );
}
