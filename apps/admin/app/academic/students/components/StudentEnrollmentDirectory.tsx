"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { Search, Users } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import { AdminSurface } from "@/components/ui/AdminSurface";
import {
  LifecycleLoadMore,
  LifecycleStatusBadge,
} from "@/components/lifecycle/LifecycleHistory";
import { lifecycleInput } from "@/components/lifecycle/LifecycleContextFields";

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
  status,
  onStatusChange,
  selectedStudentId,
  onSelect,
}: {
  status: Status;
  onStatusChange: (status: Status) => void;
  selectedStudentId: string | null;
  onSelect: (studentId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const directory = usePaginatedQuery(
    api.functions.academic.studentEnrollment.listStudentEnrollmentDirectory,
    { status },
    { initialNumItems: 25 },
  );

  const query = search.trim().toLowerCase();
  const rows = directory.results.filter((row) =>
    `${row.studentName} ${row.admissionNumber}`.toLowerCase().includes(query),
  );

  return (
    <AdminSurface
      intensity="medium"
      rounded="xl"
      className="p-4 md:p-5 space-y-4"
      aria-label="Student directory"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-950">Student directory</h2>
            <p className="text-xs text-slate-500">
              Browse active, suspended, withdrawn, graduated, or transferred-out records.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Enrollment filter
          </span>
          <select
            className={lifecycleInput}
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
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Search students
          </span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 mt-0.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              className={`${lifecycleInput} pl-9`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or admission number"
            />
          </div>
        </label>
      </div>

      {directory.status === "LoadingFirstPage" ? (
        <p role="status" className="py-4 text-center text-xs font-medium text-slate-500">
          Loading students...
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
          <p className="text-xs font-medium text-slate-600">
            No matching students found in loaded records.
            {directory.status !== "Exhausted" ? " Load more to continue searching." : ""}
          </p>
        </div>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {rows.map((row) => {
            const isSelected = row.studentId === selectedStudentId;
            return (
              <li key={row.studentId}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(row.studentId)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? "border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary/20"
                      : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {row.studentName}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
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
    </AdminSurface>
  );
}
