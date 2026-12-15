"use client";

import { useState } from "react";
import { StatusBadge, StudentStatusAvatar, workspaceInputClass } from "@school/ui";
import { staffTitle, type Member } from "./permission-workspace";

export function StaffPicker({ members, selection, onSelect }: {
  members: Member[];
  selection: string | null;
  onSelect: (member: Member) => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = members.filter(member => [member.name, staffTitle(member), ...(member.roleNames ?? []), member.legacyBaseline ? "Legacy setup" : ""].some(value => value.toLowerCase().includes(query)));
  return <div className="space-y-2 px-2.5 pb-3 min-[721px]:px-3.5">
    <label className="block space-y-1 text-xs font-extrabold">
      Find staff
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} className={workspaceInputClass} placeholder="Search by name or role" />
    </label>
    {!visible.length && <p role="status" className="py-2 text-sm text-ui-fg-muted">{members.length ? "No staff match your search." : "No active staff in this branch."}</p>}
    <ul className="space-y-1 overflow-y-auto min-[721px]:max-h-[55vh]">
      {visible.map(member => <li key={member.membershipId}>
        <button type="button" aria-pressed={selection === member.membershipId} onClick={() => onSelect(member)}
          className={`flex min-h-[54px] w-full items-center gap-2 rounded-lg border p-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg ${selection === member.membershipId ? "border-ui-border bg-[color:var(--melo-nav-selected)]" : "border-transparent hover:bg-ui-surface-subtle"}`}>
          <StudentStatusAvatar name={member.name} photoUrl={null} status="neutral" className="size-9" />
          <span className="min-w-0 break-words">
            <span className="block text-xs font-extrabold">{member.name}{member.isSelf && <span className="font-semibold text-ui-fg-muted"> (you)</span>}</span>
            <span className="block text-[11px] text-ui-fg-muted">{staffTitle(member)}</span>
            {member.legacyBaseline && <StatusBadge label="Legacy setup" className="px-1.5 py-0 text-[10px] leading-4" />}
          </span>
        </button>
      </li>)}
    </ul>
  </div>;
}
