"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import Link from "next/link";
import { ChevronRight, Printer, Search } from "lucide-react";
import type { ReportCardBatchStudent } from "@school/shared";
import { PageHeader, WorkspacePanel, WorkspaceQueueRow, workspaceContentClass, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { ClassWorkspaceContext } from "@/ClassWorkspaceContext";
import { ReportTypeSelect, useReportType } from "./ReportTypeSelect";
import { GradedClassRoster } from "./GradedClassRoster";

type Option = { id: string; name: string };
const reportPath = "/assessments/report-cards";

function PeriodSelect({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: Option[] | undefined; disabled?: boolean; onChange: (value: string) => void;
}) {
  return <label className="min-w-0 space-y-1 text-xs font-extrabold text-ui-fg-muted">
    <span>{label}</span>
    <select value={value} onChange={event => onChange(event.target.value)} disabled={disabled || !options?.length} className={`${workspaceInputClass} min-h-[52px]`}>
      <option value="">{disabled ? `Select ${label === "Term" ? "a session" : "a term"} first` : options === undefined ? "Loading…" : options.length ? `Select ${label.toLowerCase()}` : label === "Class" ? "No classes" : `No ${label.toLowerCase()}s`}</option>
      {options?.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  </label>;
}

export function ReportCardLauncher({ schoolId, branchName = "Default branch", canCertify }: {
  schoolId: Id<"schools">; branchName?: string; canCertify?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { releaseKind } = useReportType();
  const sessions = useQuery(api.functions.academic.adminSelectors.getAdminSessions, { schoolId });
  const classId = params.get("classId");
  const requestedSession = params.get("sessionId") ?? sessions?.[0]?.id;
  const session = sessions?.find(option => option.id === requestedSession);
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, session ? { schoolId, sessionId: session.id as Id<"academicSessions">, excludeArchived: true } : "skip");
  const requestedTerm = params.get("termId") ?? terms?.[0]?.id;
  const term = terms?.find(option => option.id === requestedTerm);
  const classes = useQuery(api.functions.academic.adminSelectors.getAllClasses, { schoolId });
  const klass = session && term ? classes?.find(option => option.id === classId) : undefined;
  const unavailable = Boolean((requestedSession && sessions && !session) || (requestedTerm && terms && !term) ||
    (classId && term && classes && !klass));
  const selection = session && term && klass ? {
    sessionId: session.id as Id<"academicSessions">, termId: term.id as Id<"academicTerms">, classId: klass.id as Id<"classes">,
  } : null;
  const mode = useQuery(api.functions.academic.narrativeReports.getClassMode, selection ? { classId: selection.classId, sessionId: selection.sessionId } : "skip");
  const students = useQuery(api.functions.academic.reportCards.getStudentsForReportCardBatch, selection ? { schoolId, ...selection } : "skip");
  const [search, setSearch] = useState("");
  const matches = (name: string, number: string) => [name, number].some(value => value.toLowerCase().includes(search.trim().toLowerCase()));
  const studentHref = (studentId: string) => `${reportPath}?${new URLSearchParams({ schoolId, ...selection, studentId, releaseKind })}`;
  const changeSelection = (sessionId: string, termId: string, classId: string) => {
    if (sessionId === (session?.id ?? "") && termId === (term?.id ?? "") && classId === (klass?.id ?? "")) return;
    setSearch("");
    // Same route: update the URL without reloading the workspace or leaving old results on screen.
    window.history.replaceState(null, "", `${reportPath}?${new URLSearchParams({ schoolId, sessionId, termId, classId, releaseKind })}`);
  };
  const firstStudent = students?.[0];
  const printClass = mode === "narrative" && selection
    ? () => router.push(`${reportPath}?${new URLSearchParams({ schoolId, ...selection, printClass: "1" })}`)
    : mode === "graded" && firstStudent
      ? () => router.push(`${studentHref(firstStudent.studentId)}&printClass=1`) : undefined;
  const tools = <div className="flex flex-wrap gap-2">
    {Boolean(students?.length) && <label className="relative min-w-0 flex-1 sm:flex-none">
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-3.5 size-4 text-ui-fg-muted" />
      <input type="search" aria-label="Find a student" placeholder="Name or admission no." className={`${workspaceInputClass} pl-8 text-xs`} value={search} onChange={event => setSearch(event.target.value)} />
    </label>}
    {printClass && <button className={workspaceControlClass} type="button" onClick={printClass}>
      <Printer aria-hidden="true" size={14} />{mode === "narrative" ? "Print issued reports" : "Print class batch"}
    </button>}
  </div>;

  return <div className={`${workspaceContentClass} rc-no-print`}>
    <PageHeader tone="first-bell" eyebrow={<>Academics <ChevronRight aria-hidden="true" className="size-3" /> Report cards</>}
      title="Results & Report Cards" description={mode === "narrative" ? "Review individual progress reports and print issued copies." : "Review individual reports, then release the class results to families."}
      actions={<>
        <Link className={workspaceControlClass} href={`/assessments/report-card-extras?${new URLSearchParams({ schoolId, ...selection })}`}>Term defaults &amp; remarks</Link>
        <Link className={workspaceControlClass} href={`${reportPath}/release?${new URLSearchParams({ schoolId, releaseKind, ...(mode === "graded" ? selection : null) })}`}>Release history &amp; settings</Link>
      </>} />
    {selection && klass && term && session && <ClassWorkspaceContext selection={{ schoolId, ...selection }}
      className={klass.name} termName={term.name} sessionName={session.name} />}
    <section aria-label="Report card context" className="grid grid-cols-2 gap-2 rounded-[14px] border border-ui-border bg-ui-surface p-3 sm:grid-cols-4">
      <div className="min-w-0 space-y-1 text-xs font-extrabold text-ui-fg-muted">
        <p>Branch</p><p className="flex min-h-[52px] items-center break-words rounded-lg border border-ui-border bg-ui-surface-subtle px-2.5 text-sm text-ui-fg [overflow-wrap:anywhere]">{branchName}</p>
      </div>
      <PeriodSelect label="Session" value={session?.id ?? ""} options={sessions} onChange={id => changeSelection(id, "", "")} />
      <PeriodSelect label="Term" value={term?.id ?? ""} options={terms} disabled={!session} onChange={id => changeSelection(session?.id ?? "", id, "")} />
      <PeriodSelect label="Class" value={klass?.id ?? ""} options={classes} disabled={!term} onChange={id => changeSelection(session?.id ?? "", term?.id ?? "", id)} />
    </section>
    {unavailable && <p role="status" className="text-sm font-bold text-ui-fg">This class or term isn’t available in your branch. Choose a new selection above.</p>}
    {selection && klass ? <>
      {mode === "graded" && <ReportTypeSelect />}
      {tools}
      {mode === undefined ? <p role="status" className="px-2 py-4 text-sm text-ui-fg-muted">Checking report type…</p>
        : mode === "graded" ? <GradedClassRoster key={`${selection.sessionId}:${selection.termId}:${selection.classId}:${releaseKind}`} schoolId={schoolId} selection={selection} releaseKind={releaseKind}
          className={klass.name} students={students} matches={matches} studentHref={studentHref} canCertify={canCertify}>
          <ReportStudentList title={`${klass.name} roster`} students={students} matches={matches} studentHref={studentHref} />
        </GradedClassRoster> : <ReportStudentList title={`${klass.name} roster`} students={students} matches={matches} studentHref={studentHref} narrative />}
    </> : !unavailable && <WorkspacePanel compact title="Choose a class">
      <p role="status" className="px-3.5 pb-4 text-sm text-ui-fg-muted">{sessions === undefined || (session && terms === undefined) || classes === undefined ? "Loading report options…" : sessions.length === 0 ? "No academic sessions are available." : session && terms?.length === 0 ? "No terms are available for this session." : classes.length === 0 ? "No classes are available." : "Select a session, term and class to see the roster."}</p>
    </WorkspacePanel>}
  </div>;
}

function ReportStudentList({ title, students, matches, studentHref, narrative }: {
  title: string; students: ReportCardBatchStudent[] | undefined; matches: (name: string, number: string) => boolean;
  studentHref: (studentId: string) => string; narrative?: boolean;
}) {
  const filtered = students?.filter(student => matches(student.studentName, student.admissionNumber));
  return <WorkspacePanel compact title={title} description={narrative ? "Narrative reports" : "Graded report cards"}>
    {filtered?.length ? <ul>{filtered.map(student => <WorkspaceQueueRow key={student.studentId} title={student.studentName} detail={student.admissionNumber} status={null}
      action={<Link href={studentHref(student.studentId)} className={workspaceControlClass} aria-label={`Open report for ${student.studentName}`}>Open report</Link>} />)}</ul> : <div role="status" className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">
      {!filtered ? "Loading students…" : students?.length ? "No students match your search." : <><p className="font-bold text-ui-fg">No students found</p>{narrative && <p>Use Print issued reports to check published reports for this class.</p>}</>}
    </div>}
  </WorkspacePanel>;
}
