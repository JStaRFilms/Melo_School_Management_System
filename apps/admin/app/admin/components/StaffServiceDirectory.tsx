"use client";

import { useId, useState } from "react";
import { usePaginatedQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { ChevronRight, Search } from "lucide-react";
import { StudentStatusAvatar } from "@school/ui";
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
  opensDialog = false,
}: {
  schoolId: DirectoryArgs["schoolId"];
  role: DirectoryArgs["role"];
  selectedUserId: string | null;
  onSelect: (id: DirectoryRowId) => void;
  onStatusChange?: (status: DirectoryArgs["status"]) => void;
  opensDialog?: boolean;
}) {
  const [status, setStatus] = useState<DirectoryArgs["status"]>("active");
  const [search, setSearch] = useState("");
  const searchNoteId = useId();
  const isTeacherDirectory = role === "teacher" && opensDialog;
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
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            {isTeacherDirectory ? "Service status" : "Service filter"}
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
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ui-fg-muted">
            {isTeacherDirectory ? "Search teachers" : "Search service directory"}
          </span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 mt-0.5 h-3.5 w-3.5 -translate-y-1/2 text-ui-fg-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              className={`${lifecycleInput} pl-9`}
              aria-describedby={isTeacherDirectory ? searchNoteId : undefined}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or email"
            />
          </div>
        </label>
      </div>

      {isTeacherDirectory && <p id={searchNoteId} className="text-xs text-ui-fg-muted">Search checks the teachers loaded so far.</p>}
      {directory.status === "LoadingFirstPage" ? (
        <p role="status" className="py-4 text-center text-xs font-medium text-ui-fg-muted">
          {isTeacherDirectory ? "Loading teachers…" : "Loading staff..."}
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ui-border bg-ui-surface-subtle px-4 py-6 text-center">
          <p className="text-xs font-medium text-ui-fg-muted">
            {isTeacherDirectory ? (query ? "No matching teachers in the loaded records." : `No ${status} teachers in the loaded records.`) : "No matching staff found in loaded records."}
            {directory.status !== "Exhausted" ? " Load more to continue searching." : ""}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-ui-border overflow-hidden rounded-lg border border-ui-border">
          {rows.map((row) => {
            const isSelected = selectedUserId === row.userId;
            return (
              <li key={row.userId}>
                <button
                  type="button"
                  aria-pressed={opensDialog ? undefined : isSelected}
                  aria-haspopup={opensDialog ? "dialog" : undefined}
                  onClick={() => onSelect(row.userId)}
                  className={`flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${
                    isSelected ? "bg-[color:var(--melo-nav-selected)]" : "hover:bg-ui-surface-subtle"
                  }`}
                >
                  {isTeacherDirectory && <StudentStatusAvatar name={row.name} photoUrl={null} status="neutral" className="size-9 shrink-0" />}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="truncate text-sm font-semibold text-ui-fg">
                      {row.name}
                    </p>
                    <p className="truncate text-xs text-ui-fg-muted">{row.email}</p>
                    {!isTeacherDirectory && <p className="text-[11px] font-medium capitalize text-ui-fg-muted">
                      {row.role}
                    </p>}
                  </div>
                  <LifecycleStatusBadge status={row.status} />
                  {isTeacherDirectory && <ChevronRight className="size-4 shrink-0 text-ui-fg-muted" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {directory.status !== "Exhausted" && (!isTeacherDirectory || directory.status !== "LoadingFirstPage") && (
        <div className="flex justify-center pt-1">
          <LifecycleLoadMore
            status={directory.status}
            loadMore={directory.loadMore}
            label={isTeacherDirectory ? "Load more teachers" : "Load more staff"}
          />
        </div>
      )}
    </section>
  );
}
