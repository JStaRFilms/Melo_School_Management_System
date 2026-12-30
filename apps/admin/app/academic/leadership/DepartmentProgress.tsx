"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { StatusBadge, WorkspacePanel, WorkspaceQueueRow, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { isDenied, leadership, leadershipError, setup, type Option } from "./leadership-data";

type ProgressArgs = FunctionArgs<typeof leadership.getDepartmentProgressOverview>;
type Overview = FunctionReturnType<typeof leadership.getDepartmentProgressOverview>;
type Department = FunctionReturnType<typeof leadership.getMyLeadershipScopes>["departments"][number];

export function DepartmentProgress({ schoolId }: { schoolId: Id<"schools"> }) {
  const scopes = useQuery(leadership.getMyLeadershipScopes, { schoolId });
  const [selected, setSelected] = useState<Id<"academicDepartments">>();
  const department = scopes?.departments.find(row => row._id === selected) ?? scopes?.departments[0];
  if (!scopes || !department) return <WorkspacePanel compact title="My department progress">
    {!scopes ? <p role="status" className="px-3 py-3 text-sm text-ui-fg-muted">Loading your departments…</p> :
      <p className="border-t border-ui-border px-3 py-3 text-sm text-ui-fg-muted">You aren&apos;t assigned to any departments in this branch.</p>}
  </WorkspacePanel>;
  return <div className="space-y-3">
    <DepartmentFilters key={department._id} schoolId={schoolId} department={department} departments={scopes.departments} onDepartmentChange={setSelected} />
  </div>;
}

function DepartmentFilters({ schoolId, department, departments, onDepartmentChange }: {
  schoolId: Id<"schools">; department: Department; departments: Department[];
  onDepartmentChange: (id: Id<"academicDepartments"> | undefined) => void;
}) {
  const [selectedSession, setSession] = useState<Id<"academicSessions">>();
  const [period, setPeriod] = useState<{ sessionId: Id<"academicSessions">; termId: Id<"academicTerms"> }>();
  const [selectedSubject, setSubject] = useState<Id<"subjects">>();
  const [selectedClass, setClass] = useState<Id<"classes">>();
  const sessions = useQuery(setup.listSessions, { schoolId });
  const sessionId = (sessions?.find(row => row._id === selectedSession) ?? sessions?.find(row => row.isActive) ?? sessions?.[0])?._id;
  const terms = useQuery(setup.listTermsBySession, sessionId ? { schoolId, sessionId } : "skip");
  const termId = (terms?.find(row => period?.sessionId === sessionId && row._id === period?.termId) ?? terms?.find(row => row.isActive) ?? terms?.[0])?._id;
  const subjects = useQuery(setup.listSubjects, { schoolId })?.filter(row => department.subjectIds.includes(row._id));
  const classes = useQuery(setup.listClassOptions, { schoolId });
  const subjectId = subjects?.find(row => row._id === selectedSubject)?._id;
  const klass = classes?.find(row => row._id === selectedClass);
  return <>
    <WorkspacePanel compact title="Choose a period" description="Read only. Assigned departments only.">
      <div className="grid grid-cols-2 gap-3 border-t border-ui-border p-3 md:grid-cols-3">
        <ProgressSelect label="Department" items={departments} value={department._id} onChange={onDepartmentChange} />
        <ProgressSelect label="Session" items={sessions} value={sessionId} onChange={value => { setSession(value); setPeriod(undefined); }} />
        <ProgressSelect label="Term" items={terms} value={termId} onChange={value => { if (sessionId && value) setPeriod({ sessionId, termId: value }); }} />
        <ProgressSelect label="Subject" items={subjects} value={subjectId} allLabel="All assigned subjects" onChange={setSubject} />
        <ProgressSelect label="Class" items={classes} value={klass?._id} allLabel="All classes" onChange={setClass} />
      </div>
    </WorkspacePanel>
    {sessionId && termId ? <ProgressResults key={JSON.stringify([sessionId, termId, subjectId, klass?._id])}
      scope={{ schoolId, departmentId: department._id, sessionId, termId, subjectId, classId: klass?._id }} level={klass?.level} /> :
      <p role="status" className="text-sm text-ui-fg-muted">{!sessions || (sessionId && !terms) ? "Loading periods…" : "No term is available for this session."}</p>}
  </>;
}

function ProgressSelect<I extends string>({ label, allLabel, items, value, onChange }: {
  label: string; allLabel?: string; items?: Option<I>[]; value: I | undefined; onChange: (value: I | undefined) => void;
}) {
  return <label className="block min-w-0 space-y-1 text-xs font-bold">
    <span>{label}</span>
    <select value={value ?? ""} disabled={!items?.length} className={workspaceInputClass}
      onChange={event => onChange(items?.find(row => row._id === event.target.value)?._id)}>
      {allLabel && <option value="">{allLabel}</option>}
      {!allLabel && !items?.length && <option value="">{items ? "None available" : "Loading…"}</option>}
      {items?.map(item => <option key={item._id} value={item._id}>{item.name}</option>)}
    </select>
  </label>;
}

const statusLabels = {
  complete: { label: "Complete", tone: "success", borderStyle: "solid" },
  in_progress: { label: "In progress", tone: "warning", borderStyle: "dashed" },
  not_started: { label: "Not started", tone: "neutral", borderStyle: "dotted" },
} as const;
const planCounts = { approved: "approved", pending_review: "awaiting review", draft: "draft", rejected: "rejected", archived: "archived" } as const;
const warningClass = "border-t border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg";

function ProgressResults({ scope, level }: { scope: Omit<ProgressArgs, "paginationOpts">; level?: string }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const { schoolId, departmentId, sessionId, termId, subjectId, classId } = scope;
  const requests = useMemo(() => Object.fromEntries(cursors.map((cursor, index) => [index, {
    query: leadership.getDepartmentProgressOverview,
    args: {
      schoolId, departmentId, sessionId, termId,
      ...(subjectId ? { subjectId } : {}),
      ...(classId ? { classId } : {}),
      ...(subjectId && !classId ? { paginationOpts: { cursor, numItems: 6 } } : {}),
    },
  }])), [schoolId, departmentId, sessionId, termId, subjectId, classId, cursors]);
  const pages = useQueries(requests) as Record<string, Overview | Error | undefined>;
  const loaded: Overview[] = [];
  let pending = false;
  let failure: Error | undefined;
  for (const [index, cursor] of cursors.entries()) {
    // A live update can move a page boundary. Only show pages chained to the current cursor.
    if (index && loaded[index - 1].scoreEntry.nextCursor !== cursor) break;
    const page = pages[index];
    if (!page) { pending = true; break; }
    if (page instanceof Error) { failure = page; break; }
    loaded.push(page);
  }
  if (failure) return <p role="alert" className="text-sm text-status-error-fg">
    {scope.classId && isDenied(failure) ? "This class may not offer a subject in your selection, or you no longer have access. Try another class or subject." :
      leadershipError(failure, "We couldn't load progress. Change a filter or try again.")}
  </p>;
  const nextCursor = loaded.at(-1)?.scoreEntry.nextCursor;
  const scoreLimit = loaded.some(page => page.scoreEntry.status === "limit_reached");
  const rows = [...new Map(loaded.flatMap(page => page.scoreEntry.page).map(row => [`${row.classId}:${row.subjectId}`, row] as const)).values()];
  const plans = loaded[0]?.lessonPlans ?? [];
  return <div className="grid gap-3">
    <WorkspacePanel compact title="Score-entry progress" description="Complete scores by class and subject. Individual scores aren't shown.">
      {scoreLimit && <p role="status" className={warningClass}>Some score counts exceed the reporting limit. Choose a subject or class to narrow the results.</p>}
      {rows.length ? <ul>{rows.map(row => <WorkspaceQueueRow key={`${row.classId}:${row.subjectId}`} title={`${row.className} · ${row.subjectName}`}
        detail={`${row.recordedScoreCount} of ${row.expectedStudentCount} students have complete scores`} status={<StatusBadge {...statusLabels[row.status]} />} action={null} />)}</ul> :
        !scoreLimit && !pending && <p className="border-t border-ui-border p-3 text-sm text-ui-fg-muted">No score-entry records for these filters.</p>}
      {pending && <p role="status" className="border-t border-ui-border p-3 text-sm text-ui-fg-muted">Loading score-entry progress…</p>}
      {nextCursor && <div className="border-t border-ui-border p-3"><button type="button" className={`${workspaceControlClass} w-full`} disabled={pending}
        onClick={() => setCursors([...cursors.slice(0, loaded.length), nextCursor])}>Load more</button></div>}
    </WorkspacePanel>
    <WorkspacePanel compact title="Lesson-plan review" description="Counts cover plans linked to topics in this term. A class filter narrows the counts to that class's level.">
      {plans.some(plan => plan.status === "limit_reached") && <p role="status" className={warningClass}>Some lesson-plan counts exceed the reporting limit. Choose a subject or class to narrow the results.</p>}
      {plans.length ? <ul>{plans.map(plan => {
        const counts = plan.status === "available" ? plan.counts : null;
        const details = counts && Object.entries(planCounts).flatMap(([key, label]) => {
          const count = counts[key as keyof typeof planCounts];
          return count ? [`${count} ${label}`] : [];
        });
        return <WorkspaceQueueRow key={plan.subjectId} title={`${plan.subjectName} · ${level ?? "All levels"}`}
          detail={details ? details.join(" · ") || "No plans for this term" : "Counts unavailable"}
          status={counts ? <StatusBadge label={`${Object.values(counts).reduce((sum, count) => sum + count, 0)} plans`} /> :
            <StatusBadge tone="warning" borderStyle="dashed" label="Limit reached" />} action={null} />;
      })}</ul> : <p className="border-t border-ui-border p-3 text-sm text-ui-fg-muted">
        {!loaded.length ? "Loading lesson-plan review…" : scoreLimit && scope.classId ? "Choose a subject to see lesson-plan counts for this class's level." : "No lesson-plan records for these filters."}
      </p>}
    </WorkspacePanel>
  </div>;
}
