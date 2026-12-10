"use client";

import { useState } from "react";
import type { Id } from "@school/convex/_generated/dataModel";
import { workspaceInputClass } from "@school/ui";
import type { TimetableOptions } from "./schedule";

export function TeacherPicker({ label, teachers, selected, disabled, onSelect }: {
  label: string; teachers: TimetableOptions["teachers"]; selected?: Id<"users">; disabled?: boolean; onSelect: (teacher?: Id<"users">) => void;
}) {
  const [search, setSearch] = useState("");
  const searchKey = search.trim().toLocaleLowerCase();
  const matches = teachers.filter(row => row.id === selected || row.label.toLocaleLowerCase().includes(searchKey));
  return <div className="space-y-2 text-xs font-bold">
    <label className="block">Find a teacher<input type="search" value={search} className={`${workspaceInputClass} mt-1`} placeholder="Name" disabled={disabled} onChange={event => setSearch(event.target.value)} /></label>
    <label className="block">{label}<select value={selected ?? ""} disabled={disabled} className={`${workspaceInputClass} mt-1`} onChange={event => onSelect(matches.find(row => row.id === event.target.value)?.id)}>
      <option value="">{matches.length ? "Choose a teacher" : "No matching teachers"}</option>
      {matches.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select></label>
  </div>;
}
