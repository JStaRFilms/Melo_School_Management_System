import Link from "next/link";
import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";
import { MetricCard, StatusBadge, WorkspacePanel } from "@school/ui";

export type ClassRow = FunctionReturnType<typeof api.functions.academic.academicSetup.listClasses>[number];

const stages = ["Nursery", "Primary", "Junior secondary", "Senior secondary", "Secondary"];
const columns = "min-[1024px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1.4fr)_minmax(4rem,.6fr)_minmax(3.5rem,.5fr)_minmax(13rem,1.45fr)]";
const actionClass = "inline-flex min-h-11 items-center gap-1 px-1 text-xs font-extrabold text-ui-accent-fg hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ui-accent-fg";

function classStage(row: ClassRow) {
  if (row.level !== "Secondary") return row.level;
  if (/^(jss(?=\W|\d|$)|junior secondary\b)/i.test(row.gradeName)) return "Junior secondary";
  if (/^(sss?(?=\W|\d|$)|senior secondary\b)/i.test(row.gradeName)) return "Senior secondary";
  return "Secondary";
}

export function ClassList({ classes, search, hasSession, currentSession, canSeeFormTeachers, canSeeLearners, canListTeachers, highlighted,
  rosterHref, onEdit, onTeacher, onArchive }: {
  classes: ClassRow[]; search: string; hasSession: boolean; currentSession: boolean; canSeeFormTeachers: boolean; canSeeLearners: boolean;
  canListTeachers: boolean; highlighted?: string;
  rosterHref: (row: ClassRow) => string | undefined;
  onEdit: (row: ClassRow) => void; onTeacher: (row: ClassRow) => void; onArchive: (row: ClassRow) => void;
}) {
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = classes.filter(row => (!unassignedOnly || !canSeeFormTeachers || !hasSession || !row.formTeacherId) &&
    [row.name, row.gradeName, row.classLabel, hasSession && canSeeFormTeachers ? row.formTeacherName : undefined]
      .some(value => value?.toLowerCase().includes(query)));
  const groups = new Map<string, ClassRow[]>();
  for (const row of filtered) {
    const stage = classStage(row);
    const group = groups.get(stage);
    if (group) group.push(row);
    else groups.set(stage, [row]);
  }
  const orderedStages = [...new Set([...stages, ...groups.keys()])];
  const hasLearnerCounts = hasSession && canSeeLearners && classes.every(row => row.studentCount !== undefined);
  const hasTeacherProjection = hasSession && canSeeFormTeachers;
  const unassigned = classes.filter(row => !row.formTeacherId).length;

  return <>
    <div className="grid grid-cols-3 overflow-hidden rounded-xl border border-ui-border">
      <MetricCard grouped compact label="Active classes" value={String(classes.length)} hint="Across the school" />
      <MetricCard grouped compact className="border-l border-ui-border" label={currentSession ? "Active learners" : "Learner placements"}
        value={hasLearnerCounts ? String(classes.reduce((count, row) => count + (row.studentCount ?? 0), 0)) : "—"}
        hint={!hasSession ? "No session" : !canSeeLearners ? "Restricted" : !hasLearnerCounts ? "Unavailable" : currentSession ? "In the selected session" : "Recorded for this session"} />
      <MetricCard grouped compact appearance={hasTeacherProjection ? "hero" : "default"} className="border-l border-ui-border"
        label="Need a form teacher" value={hasTeacherProjection ? String(unassigned) : "—"}
        hint={!hasSession ? "No session" : !canSeeFormTeachers ? "Restricted" : undefined}
        footer={hasTeacherProjection && <button type="button" aria-pressed={unassignedOnly} onClick={() => setUnassignedOnly(value => !value)}
          className="-mt-1.5 min-h-11 text-left text-xs font-bold underline underline-offset-2 focus-visible:outline focus-visible:outline-2">
          {unassignedOnly ? "Show all classes" : "Show classes without one"}
        </button>} />
    </div>
    <WorkspacePanel compact stackActionOnMobile title="Class list" description={canSeeLearners ? "Open a roster in Students or edit the class here." : "Manage classes and the subjects they offer."}
      action={<span aria-live="polite" className="text-[11px] font-bold uppercase tracking-wider text-ui-fg-muted">{filtered.length} {filtered.length === 1 ? "class" : "classes"}</span>}>
      {filtered.length > 0 && <div aria-hidden="true" className={`hidden gap-2.5 border-t border-ui-border bg-ui-surface-subtle px-3 py-1.5 text-xs font-extrabold min-[1024px]:grid ${columns}`}>
        <span>Class</span><span>Form teacher</span><span>Learners</span><span>Subjects</span><span className="sr-only">Actions</span>
      </div>}
      {orderedStages.map(stage => {
        const rows = groups.get(stage);
        if (!rows) return null;
        return <section key={stage} aria-label={stage}>
          <h3 className="flex items-center gap-2 border-t border-ui-border bg-ui-surface-subtle px-3 py-1.5 text-sm font-extrabold">
            {stage} <span className="text-xs font-semibold text-ui-fg-muted">{rows.length} {rows.length === 1 ? "class" : "classes"}</span>
          </h3>
          <ul>{rows.map(row => {
            const href = rosterHref(row);
            return <li key={row._id} aria-label={row.name} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-t border-ui-border px-3 py-1.5 text-xs min-[1024px]:min-h-[59px] ${columns} ${highlighted === row._id ? "bg-[color:var(--melo-nav-selected)]" : ""}`}>
              <div className="min-w-0 break-words"><h4 className="text-sm font-extrabold">{row.gradeName || row.name}</h4>
                {row.classLabel && <p className="text-ui-fg-muted">{row.classLabel}</p>}
              </div>
              <div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2 min-[1024px]:col-span-1 min-[1024px]:row-start-auto">
                {!hasTeacherProjection ? <span className="text-ui-fg-muted">{hasSession ? "Teacher restricted" : "No session"}</span>
                  : row.formTeacherId ? <strong className="break-words">{row.formTeacherName ?? "Teacher name unavailable"}</strong>
                  : <StatusBadge label="No active teacher" tone="warning" borderStyle="dashed" />}
                {hasSession && canListTeachers && <button type="button" className={actionClass} onClick={() => onTeacher(row)}>
                  {row.formTeacherId ? "Change teacher" : "Assign teacher"}
                </button>}
              </div>
              <span className="col-start-2 row-start-1 tabular-nums min-[1024px]:col-start-auto min-[1024px]:row-start-auto">
                {!hasSession ? <span className="text-ui-fg-muted">Learners unavailable</span>
                  : !canSeeLearners ? <span className="text-ui-fg-muted">Learners restricted</span>
                  : row.studentCount === undefined ? <span className="text-ui-fg-muted">Learners unavailable</span>
                  : <>{row.studentCount}{currentSession
                    ? <span className="min-[1024px]:sr-only"> {row.studentCount === 1 ? "learner" : "learners"}</span>
                    : " recorded"}</>}
              </span>
              <span className="self-center tabular-nums">{row.subjectNames.length}<span className="min-[1024px]:sr-only"> {row.subjectNames.length === 1 ? "subject" : "subjects"}</span></span>
              <div className="flex flex-wrap justify-end gap-x-1.5">
                {href && <Link href={href} className={actionClass}>Open roster <span aria-hidden="true">↗</span></Link>}
                <button type="button" className={actionClass} onClick={() => onEdit(row)}>Edit</button>
                <button type="button" className={actionClass} onClick={() => onArchive(row)}>Archive</button>
              </div>
            </li>;
          })}</ul>
        </section>;
      })}
      {!filtered.length && <p className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">
        {!classes.length ? "No active classes yet." : "No classes match this view."}
      </p>}
    </WorkspacePanel>
  </>;
}
