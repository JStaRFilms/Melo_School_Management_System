"use client";

import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Doc, Id } from "@school/convex/_generated/dataModel";
import { workspaceControlClass, workspaceInputClass } from "@school/ui";
import { fieldClass } from "../OperationReview";

export type PayeeChoice = { userId: Id<"users">; name: string; kind: Doc<"payrollObligations">["payeeKind"] };
const roles: Partial<Record<Doc<"users">["role"], string>> = { staff: "Staff", admin: "Administrator", teacher: "Teacher" };

export function PayeePicker({ schoolId, selected, onSelect }: {
  schoolId: Id<"schools">;
  selected: PayeeChoice | null;
  onSelect: (staff: PayeeChoice | null) => void;
}) {
  const [kind, setKind] = useState<PayeeChoice["kind"]>("staff");
  const [name, setName] = useState("");
  const searching = name.trim().length >= 2;
  const results = useQuery(api.functions.payroll.searchPayees, searching && !selected ? { schoolId, name, payeeKind: kind } : "skip");
  return <div className="space-y-2">
    <label className={fieldClass}>Pay type<select className={workspaceInputClass} value={kind} onChange={event => {
      setKind(event.target.value === "bus_driver" ? "bus_driver" : "staff"); onSelect(null);
    }}><option value="staff">Staff</option><option value="bus_driver">Bus driver</option></select></label>
    {selected ? <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p>Selected: {selected.name}</p>
      <button type="button" className={workspaceControlClass} onClick={() => onSelect(null)}>Change staff member</button>
    </div> : <>
      <label className={fieldClass}>Find a staff member<input type="search" value={name} onChange={event => setName(event.target.value)}
        maxLength={100} className={workspaceInputClass} /></label>
      {!searching ? <p className="text-sm text-ui-fg-muted">Enter at least two characters of a name.</p>
        : results === undefined ? <p role="status" className="text-sm text-ui-fg-muted">Finding staff…</p>
        : results.length ? <ul className="flex flex-wrap gap-2">{results.map(staff => <li key={staff.userId}>
          <button type="button" className={workspaceControlClass} onClick={() => onSelect({ userId: staff.userId, name: staff.name, kind })}>
            {staff.name}{roles[staff.role] ? ` · ${roles[staff.role]}` : ""}
          </button>
        </li>)}</ul> : <p className="text-sm text-ui-fg-muted">No matching active staff.</p>}
    </>}
  </div>;
}
