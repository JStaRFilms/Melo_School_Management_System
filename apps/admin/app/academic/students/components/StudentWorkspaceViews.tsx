"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { ChevronRight } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { MetricCard, StatusBadge, StudentStatusGrid, WorkspacePanel, WorkspaceProgressTrack, workspaceControlClass } from "@school/ui";
import { studentWorkspaceHref } from "../student-workspace-links";

type SessionScope = { schoolId: Id<"schools">; sessionId: Id<"academicSessions"> };
const totalsClass = "grid grid-cols-3 gap-px overflow-hidden rounded-[14px] border border-ui-border bg-ui-border";
const classColumns = "grid grid-cols-[minmax(0,1.3fr)_minmax(0,.7fr)_minmax(0,1fr)_12px] items-center gap-1.5 px-2.5 min-[721px]:grid-cols-[minmax(0,1.25fr)_minmax(0,.95fr)_minmax(0,.8fr)_16px] min-[721px]:gap-3 min-[721px]:px-4";
const quietText = "text-sm text-ui-fg-muted";

function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function StudentsOverview({ schoolId, sessionId, termId, directoryHref }: SessionScope & {
  termId?: Id<"academicTerms">; directoryHref?: string;
}) {
  const overview = useQuery(api.functions.academic.studentWorkspace.getStudentsOverview, { schoolId, sessionId, ...(termId && { termId }) });
  if (!overview) return <p role="status" className={quietText}>Loading student totals…</p>;
  const { activeStudents, activeClasses, needsSetup, inactive, classes, sessionSnapshot } = overview;
  const classCount = `${activeClasses} active ${activeClasses === 1 ? "class" : "classes"}`;
  return <>
    <section aria-label="Student totals" className={totalsClass}>
      <MetricCard compact grouped label="Active students" value={String(activeStudents)} hint={`Across ${classCount}`} />
      <MetricCard compact grouped appearance="hero" label="Needs setup" value={String(needsSetup)} hint="Missing subjects or guardian link" />
      <MetricCard compact grouped label="Inactive / archived" value={String(inactive)} hint="Graduated, withdrawn or archived in this branch" />
    </section>
    <div className="grid items-start gap-3 min-[721px]:grid-cols-[minmax(0,2.4fr)_minmax(175px,1fr)]">
      <WorkspacePanel compact title="Students by class" description={`${classCount} · ${countLabel(activeStudents, "active student")}`}
        action={classes.length > 1 ? <span className="text-right font-[family-name:var(--melo-font-mono)] text-[10px] font-semibold uppercase tracking-wide text-ui-fg-muted">Largest classes first</span> : undefined}>
        {classes.length ? <>
          <div aria-hidden="true" className={`${classColumns} min-h-8 border-y border-ui-border bg-ui-surface-subtle text-[10px] font-extrabold text-ui-fg-muted`}>
            <span>Class</span><span>Enrolled</span><span>Setup</span>
          </div>
          <ul aria-label="Classes" className="divide-y divide-ui-border">
            {classes.map(row => {
              const { classId, name, formTeacherName, enrolledCount, seatCapacity, readiness, missingSubjectsCount, missingGuardianCount } = row;
              return <li key={classId}>
                <Link href={studentWorkspaceHref("students", { schoolId, classId, sessionId, termId })}
                  className={`${classColumns} min-h-[58px] py-2 text-xs leading-tight hover:bg-[color:var(--melo-nav-selected)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ui-accent-fg min-[721px]:text-[13px]`}>
                  <span className="[overflow-wrap:anywhere]"><strong className="font-extrabold">{name}</strong>
                    {formTeacherName && <small className="mt-0.5 block text-[11px] text-ui-fg-muted">{formTeacherName}</small>}
                  </span>
                  <span className="grid gap-1 font-extrabold tabular-nums"><span>{enrolledCount}{seatCapacity !== null ? ` / ${seatCapacity}` : ""}</span>
                    {seatCapacity !== null && seatCapacity > 0 && <WorkspaceProgressTrack label={`${name} seats filled`} percent={enrolledCount / seatCapacity * 100} />}
                  </span>
                  <span className="grid justify-items-start gap-1">
                    {readiness === "empty" ? <span className="text-[11px] text-ui-fg-muted">No students</span>
                      : readiness === "ready" ? <StatusBadge label="All set" tone="success" className="!rounded-md !px-1.5 !py-0 !text-[10px]" /> : <>
                        {missingSubjectsCount > 0 && <SetupBadge label={`${missingSubjectsCount} missing subjects`} />}
                        {missingGuardianCount > 0 && <SetupBadge label={`${missingGuardianCount} no guardian`} />}
                      </>}
                  </span>
                  <ChevronRight className="size-3.5 text-ui-accent-fg" aria-hidden="true" />
                </Link>
              </li>;
            })}
          </ul>
        </> : <p className="px-3 pb-3 text-sm text-ui-fg-muted">No active classes in this branch.</p>}
      </WorkspacePanel>
      <aside className="hidden min-[721px]:block">
        <WorkspacePanel compact title="Session snapshot">
          <div className="grid gap-3 px-3.5 pb-3.5">
            {sessionSnapshot.portalPercent !== null ? <div className="grid gap-1.5">
              <p className="text-3xl font-extrabold tabular-nums tracking-tight">{sessionSnapshot.portalPercent}%</p>
              <p className="text-xs text-ui-fg-muted">{sessionSnapshot.portalCovered} of {activeStudents} active students have family portal access today</p>
              <WorkspaceProgressTrack label="Family portal coverage" percent={sessionSnapshot.portalPercent} />
            </div> : <p className={quietText}>{sessionSnapshot.portalEnabled ? "No active students recorded for this session." : "Family portal is off for this branch."}</p>}
            <dl className="divide-y divide-ui-border border-t border-ui-border text-xs font-semibold">
              <div className="flex justify-between gap-2 py-2"><dt>New intakes on the roster</dt><dd>{sessionSnapshot.newIntakes}</dd></div>
              <div className="flex justify-between gap-2 py-2"><dt>Promoted into this session</dt><dd>{sessionSnapshot.promoted}</dd></div>
            </dl>
            {directoryHref && <Link className={`${workspaceControlClass} justify-self-start`} href={directoryHref}>Student directory</Link>}
          </div>
        </WorkspacePanel>
      </aside>
    </div>
  </>;
}

function SetupBadge({ label }: { label: string }) {
  return <StatusBadge label={label} tone="warning" borderStyle="dashed" className="!whitespace-normal !rounded-md !px-1.5 !py-1 !text-[10px] !leading-tight" />;
}

export function ClassRoster({ schoolId, classId, sessionId, selectedStudentId, onSelect, actions }: SessionScope & {
  classId: Id<"classes">;
  selectedStudentId: string | null;
  onSelect: (id: string) => void;
  actions?: ReactNode;
}) {
  const roster = useQuery(api.functions.academic.studentWorkspace.getClassRoster, { schoolId, classId, sessionId });
  if (!roster) return <p role="status" className={quietText}>Loading class roster…</p>;
  const subjectHint = roster.classSubjectCount === null ? "Subject choices recorded for this session"
    : roster.classSubjectCount === 0 ? "No subjects offered in this class"
      : `${countLabel(roster.classSubjectCount, "class subject")} offered`;
  return <>
    <section aria-label="Class totals" className={totalsClass}>
      <MetricCard compact grouped label="Active students" value={String(roster.activeStudents)} hint="Across the session" />
      <MetricCard compact grouped appearance="hero" label="Needs setup" value={String(roster.needsSetup)} hint="Missing subjects or guardian link" />
      <MetricCard compact grouped label="Guardian linked" value={String(roster.guardianLinked)} hint={`Of ${countLabel(roster.activeStudents, "active student")}`} />
    </section>
    <WorkspacePanel title="Class roster" compact stackActionOnMobile description={`${countLabel(roster.activeStudents, "active student")} · ${subjectHint}`}
      action={actions && <div className="flex flex-wrap gap-2 min-[721px]:justify-end">{actions}</div>}>
      <div className="px-2.5 pb-2.5 min-[721px]:px-3.5 min-[721px]:pb-3.5">
        {roster.students.length ? <StudentStatusGrid selectedId={selectedStudentId ?? undefined} onSelect={onSelect} students={roster.students.map(student => ({
          id: student.studentId, name: student.name, photoUrl: student.photoUrl,
          status: student.status === "ready" ? "ready" : "needs_setup",
          statusLabel: student.status === "missingSubjects" ? "Missing subjects" : countLabel(student.subjectCount, "subject"),
          detail: `${student.admissionNumber} · ${student.hasGuardianLink ? "Guardian linked" : "No guardian linked"}`,
        }))} /> : <p className={quietText}>No active students are recorded for this class and session.</p>}
      </div>
    </WorkspacePanel>
  </>;
}
