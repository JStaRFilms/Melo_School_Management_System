"use client";

import { useId, useState } from "react";
import { usePaginatedQuery } from "convex/react";
import { ChevronDown } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import { workspaceControlClass, workspaceInputClass } from "@school/ui";
import { MAX_BILL_CLASSES, MAX_BILL_RECIPIENTS, type BillClass, type BillPeriod, type Recipient, type Selection } from "./one-off-bill";

export function OneOffBillRecipients({ period, classes, selection, onChange, busy }: {
  period: BillPeriod;
  classes?: BillClass[];
  selection: Selection;
  onChange: (selection: Selection) => void;
  busy: boolean;
}) {
  const [search, setSearch] = useState("");
  const byStudent = new Map<Recipient["studentId"], { student: Recipient; classes: BillClass[] }>();
  let count = 0;
  for (const [classId, rows] of selection) {
    const group = classes?.find(item => item.classId === classId);
    count += rows.length;
    if (!group) continue;
    for (const student of rows) {
      const existing = byStudent.get(student.studentId);
      if (existing) existing.classes.push(group);
      else byStudent.set(student.studentId, { student, classes: [group] });
    }
  }
  const overlaps = [...byStudent.values()].filter(item => item.classes.length > 1);
  function update(classId: BillClass["classId"], rows: Recipient[]) {
    const next = new Map(selection);
    if (rows.length) next.set(classId, rows);
    else next.delete(classId);
    onChange(next);
  }
  function resolve(studentId: Recipient["studentId"], classId: BillClass["classId"]) {
    const next = new Map(selection);
    for (const [otherClass, rows] of next) {
      if (otherClass === classId) continue;
      const remaining = rows.filter(row => row.studentId !== studentId);
      if (remaining.length) next.set(otherClass, remaining);
      else next.delete(otherClass);
    }
    onChange(next);
  }
  return <fieldset disabled={busy} className="grid min-w-0 gap-2">
    <legend className="mb-2 text-sm font-extrabold">Who should receive this bill?</legend>
    <p className="text-xs text-ui-fg-muted">Open a class to load its roster. Select everyone once the roster is complete, or check individual students. Search doesn’t change your selection.</p>
    <label className="grid gap-1 text-xs font-extrabold">Find students
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name or admission number" className={workspaceInputClass} />
    </label>
    {!classes ? <p role="status" className="text-sm">Loading classes…</p> : classes.length === 0 && <p className="text-sm">No classes are available for this session.</p>}
    <div className="grid gap-2">
      {classes?.map((group, index) => {
        const chosen = selection.get(group.classId) ?? [];
        return <BillRoster key={group.classId} period={period} group={group} initiallyOpen={index === 0} search={search.trim().toLowerCase()}
          chosen={chosen} limit={selection.size >= MAX_BILL_CLASSES && !chosen.length ? 0 : MAX_BILL_RECIPIENTS - count + chosen.length}
          onChange={rows => update(group.classId, rows)} />;
      })}
    </div>
    {overlaps.length > 0 && <section aria-label="Overlapping enrolment" className="grid gap-2 rounded-lg border border-ui-border bg-ui-surface-subtle p-3 text-sm">
      <h3 className="font-extrabold">Choose one class for each student listed here</h3>
      <p className="text-ui-fg-muted">They appear in more than one selected class. Your choice won’t change their enrolment.</p>
      {overlaps.map(({ student, classes: groups }) => <fieldset key={student.studentId} className="flex flex-wrap gap-2">
        <legend className="font-bold">{student.name} · {student.admissionNumber}</legend>
        {groups.map(group => <button key={group.classId} type="button" className={workspaceControlClass}
          onClick={() => resolve(student.studentId, group.classId)}>Use {group.name} for {student.name}</button>)}
      </fieldset>)}
    </section>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p aria-live="polite" className="text-xs text-ui-fg-muted">{byStudent.size} {byStudent.size === 1 ? "student" : "students"} selected · {selection.size} {selection.size === 1 ? "class" : "classes"}
        {overlaps.length > 0 && ` · ${count} selections, with overlaps`}</p>
      <button type="button" className={workspaceControlClass} disabled={!selection.size} onClick={() => onChange(new Map())}>Clear selection</button>
    </div>
    <p className="text-xs text-ui-fg-muted">Up to {MAX_BILL_RECIPIENTS} students in {MAX_BILL_CLASSES} classes per bill.</p>
  </fieldset>;
}

function BillRoster({ period, group, initiallyOpen, search, chosen, limit, onChange }: {
  period: BillPeriod;
  group: BillClass;
  initiallyOpen: boolean;
  search: string;
  chosen: Recipient[];
  limit: number;
  onChange: (rows: Recipient[]) => void;
}) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const [activated, setActivated] = useState(initiallyOpen);
  const panel = useId();
  const { schoolId, sessionId, termId } = period;
  const { classId, name } = group;
  const query = usePaginatedQuery(api.functions.billingClassBills.listAdHocBillRecipients,
    activated ? { schoolId, sessionId, termId, classId } : "skip", { initialNumItems: 25 });
  const roster = [...new Map(query.results.map(row => [row.studentId, row])).values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.admissionNumber.localeCompare(b.admissionNumber));
  const complete = activated && query.status === "Exhausted";
  const selected = new Set(chosen.map(row => row.studentId));
  const rosterIds = new Set(roster.map(row => row.studentId));
  const missing = complete ? chosen.filter(row => !rosterIds.has(row.studentId)) : [];
  const all = complete && roster.length > 0 && selected.size === roster.length && roster.every(row => selected.has(row.studentId));
  const shown = roster.filter(row => `${row.name} ${row.admissionNumber}`.toLowerCase().includes(search));
  return <div className="overflow-hidden rounded-lg border border-ui-border">
    <div className="flex items-center gap-1 bg-ui-surface-subtle px-2">
      <label className="grid size-11 shrink-0 cursor-pointer place-items-center has-[:disabled]:cursor-default">
        <input type="checkbox" aria-label={`Select all enrolled students in ${name}`} checked={all}
          ref={input => { if (input) input.indeterminate = chosen.length > 0 && !all; }}
          disabled={!all && (!complete || roster.length === 0 || roster.length > limit)} onChange={() => onChange(all ? [] : roster)} />
      </label>
      <button type="button" aria-expanded={expanded} aria-controls={panel} onClick={() => { setActivated(true); setExpanded(!expanded); }}
        className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 text-left text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-fg">
        <span className="break-words"><strong className="block">{name}</strong>
          <span className="text-ui-fg-muted">{chosen.length} selected{complete ? ` of ${roster.length} enrolled` : " · roster incomplete"}</span>
        </span>
        <ChevronDown aria-hidden="true" className={`mr-1 size-4 shrink-0 ${expanded ? "rotate-180" : ""}`} />
      </button>
    </div>
    <div id={panel} hidden={!expanded} className="space-y-2 border-t border-ui-border">
      {(query.status === "LoadingFirstPage" || query.status === "LoadingMore") && <p role="status" className="px-3 py-2 text-xs text-ui-fg-muted">Loading enrolled students…</p>}
      {missing.length > 0 && <div className="px-3 py-2 text-xs">
        <p role="alert">These selected students no longer appear in this roster. Update the selection before reviewing.</p>
        {missing.map(row => <button key={row.studentId} type="button" className={workspaceControlClass}
          onClick={() => onChange(chosen.filter(student => student.studentId !== row.studentId))}>Remove {row.name}</button>)}
      </div>}
      {complete && !roster.length && <p className="px-3 py-2 text-sm text-ui-fg-muted">No students are enrolled in this class for this session.</p>}
      {roster.length > 0 && <ul aria-label={`Enrolled students in ${name}`} className="max-h-44 divide-y divide-ui-border overflow-y-auto">
        {shown.map(row => <li key={row.studentId}><label className="flex min-h-11 items-center gap-2 px-3 py-1 text-xs">
          <input type="checkbox" checked={selected.has(row.studentId)} disabled={!selected.has(row.studentId) && chosen.length >= limit}
            onChange={() => onChange(selected.has(row.studentId) ? chosen.filter(student => student.studentId !== row.studentId) : [...chosen, row])} />
          <strong className="min-w-0 flex-1 break-words">{row.name}</strong>
          <span className="min-w-0 break-words text-ui-fg-muted">{row.admissionNumber}</span>
        </label></li>)}
        {shown.length === 0 && <li className="p-3 text-xs text-ui-fg-muted">{complete ? "No matching students in this class." : "No matches among the students loaded."}</li>}
      </ul>}
      {query.status === "CanLoadMore" && <button type="button" className={`${workspaceControlClass} m-2`} onClick={() => query.loadMore(25)}>Load more students</button>}
      {chosen.length > 0 && !all && <button type="button" className={`${workspaceControlClass} m-2`} onClick={() => onChange([])}>Clear {name} selection</button>}
      {complete && roster.length > limit && <p className="px-3 py-2 text-xs text-ui-fg-muted">The whole class would exceed the bill limits. Select individual students or remove another selection.</p>}
    </div>
  </div>;
}
