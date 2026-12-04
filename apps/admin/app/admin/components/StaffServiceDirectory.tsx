"use client";

import { useState } from "react";
import { usePaginatedQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { Search } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import {
  LifecycleLoadMore,
  LifecycleStatusBadge,
} from "@/components/lifecycle/LifecycleHistory";
import { lifecycleInput } from "@/components/lifecycle/LifecycleContextFields";

type DirectoryArgs = FunctionArgs<
  typeof api.functions.academic.academicSetup.listStaffServiceDirectory
>;
type DirectoryRowId = FunctionArgs<
  typeof api.functions.academic.academicSetup.getStaffServiceProfile
>["userId"];

export function StaffServiceDirectory({
  schoolId,
  role,
  selectedUserId,
  onSelect,
  onStatusChange,
}: {
  schoolId: DirectoryArgs["schoolId"];
  role: DirectoryArgs["role"];
  selectedUserId: string | null;
  onSelect: (id: DirectoryRowId) => void;
  onStatusChange?: (status: DirectoryArgs["status"]) => void;
}) {
  const [status, setStatus] = useState<DirectoryArgs["status"]>("active");
  const [search, setSearch] = useState("");
  const directory = usePaginatedQuery(
    api.functions.academic.academicSetup.listStaffServiceDirectory,
    { schoolId, role, status },
    { initialNumItems: 25 },
  );

  const query = search.trim().toLowerCase();
  const rows = directory.results.filter((row) =>
    `${row.name} ${row.email}`.toLowerCase().includes(query),
  );

  return (
    <section
      className="space-y-4"
      aria-label={`${role ?? "Staff"} service directory`}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Service filter
          </span>
          <select
            className={lifecycleInput}
            value={status}
            onChange={(e) => {
              const next = e.target.value === "departed" ? "departed" : "active";
              setStatus(next);
              onStatusChange?.(next);
            }}
          >
            <option value="active">Active</option>
            <option value="departed">Departed</option>
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Search service directory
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
              placeholder="Name or email"
            />
          </div>
        </label>
      </div>

      {directory.status === "LoadingFirstPage" ? (
        <p role="status" className="py-4 text-center text-xs font-medium text-slate-500">
          Loading staff...
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
          <p className="text-xs font-medium text-slate-600">
            No matching staff found in loaded records.
            {directory.status !== "Exhausted" ? " Load more to continue searching." : ""}
          </p>
        </div>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((row) => {
            const isSelected = selectedUserId === row.userId;
            return (
              <li key={row.userId}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(row.userId)}
                  className={`flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition cursor-pointer ${
                    isSelected
                      ? "border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary/20"
                      : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-semibold text-slate-950">
                      {row.name}
                    </p>
                    <p className="truncate text-xs text-slate-500">{row.email}</p>
                    <p className="text-[11px] font-medium capitalize text-slate-400">
                      {row.role}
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
            label="Load more staff"
          />
        </div>
      )}
    </section>
  );
}
