"use client";

import { useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import Link from "next/link";
import { Printer } from "lucide-react";
import type { ReportCardBatchStudent } from "@school/shared";
import { PageHeader, WorkspacePanel, WorkspaceQueueRow, workspaceContentClass, workspaceControlClass, workspaceIdentityLinkClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { ClassWorkspaceContext } from "@/ClassWorkspaceContext";
import { ReportTypeSelect, useReportType } from "./ReportTypeSelect";
import { GradedClassRoster } from "./GradedClassRoster";
import { StudentQuickDrawer } from "../../../admin/records/StudentQuickDrawer";

type Option = { id: string; name: string };
type PeriodDraft = { sessionId: string; termId: string; classId: string };
const reportPath = "/assessments/report-cards";

function PeriodSelect({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: Option[] | undefined; disabled?: boolean; onChange: (value: string) => void;
}) {
  return <label className="min-w-0 space-y-1 text-xs font-extrabold text-ui-fg-muted">
    <span>{label}</span>
    <select value={value} onChange={event => onChange(event.target.value)} disabled={disabled || !options?.length} className={workspaceInputClass}>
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
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<PeriodDraft | null>(null);
  const [drawer, setDrawer] = useState<{ studentId: Id<"students">; href: string; key: string }>();
  const scopeKey = selection && `${schoolId}:${selection.sessionId}:${selection.termId}:${selection.classId}:${releaseKind}`;
  const openStudent = (studentId: string, href: string) => {
    if (scopeKey) setDrawer({ studentId: studentId as Id<"students">, href, key: scopeKey });
  };
  const chooser = draft !== null || !selection;
  const editing = draft ?? { sessionId: session?.id ?? "", termId: term?.id ?? "", classId: klass?.id ?? "" };
  const editingSession = sessions?.find(option => option.id === editing.sessionId);
  const editingTerms = useQuery(api.functions.academic.adminSelectors.getTermsBySession,
    chooser && editingSession && editingSession.id !== session?.id
      ? { schoolId, sessionId: editingSession.id as Id<"academicSessions">, excludeArchived: true } : "skip");
  const choices = editingSession?.id === session?.id ? terms : editingTerms;
  const validDraft = editingSession && choices?.some(option => option.id === editing.termId) && classes?.some(option => option.id === editing.classId);
  const activeSelection = chooser ? null : selection;
  const mode = useQuery(api.functions.academic.narrativeReports.getClassMode, activeSelection ? { schoolId, classId: activeSelection.classId, sessionId: activeSelection.sessionId } : "skip");
  const students = useQuery(api.functions.academic.reportCards.getStudentsForReportCardBatch, activeSelection ? { schoolId, ...activeSelection } : "skip");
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
  const tools = <div className={`grid items-end gap-2 border-b border-ui-border px-2.5 py-2.5 sm:px-3.5 ${mode === "graded" ? "grid-cols-2 min-[840px]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]" : "sm:grid-cols-[minmax(0,1fr)_auto]"}`}>
    {mode === "graded" && <ReportTypeSelect inToolbar />}
    <label className="min-w-0 space-y-1 text-xs font-bold">
      <span>Find student</span>
      <input type="search" aria-label="Find a student" placeholder="Name or admission no." className={`${workspaceInputClass} text-xs`} value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    <button className={`${workspaceControlClass} justify-self-start whitespace-nowrap ${mode === "graded" ? "col-span-2 min-[840px]:col-span-1" : ""}`} type="button" onClick={printClass} disabled={!printClass}>
      <Printer aria-hidden="true" size={14} className="hidden sm:block" />{mode === "narrative" ? "Print issued reports" : "Print class batch"}
    </button>
  </div>;

  if (chooser) return <div className={`${workspaceContentClass} rc-no-print`}>
    <PageHeader tone="first-bell" eyebrow="Academics / Report Cards" title="Choose a class" description="Choose the term and class whose reports you want to review." />
    <WorkspacePanel compact headingTone="hero" title="Class and term">
      <form className="space-y-3 p-3.5" onSubmit={event => {
        event.preventDefault();
        if (!validDraft) return;
        changeSelection(editing.sessionId, editing.termId, editing.classId);
        setDraft(null);
      }}>
        <p className="text-xs text-ui-fg-muted">Branch: <strong>{branchName}</strong></p>
        {unavailable && !draft && <p role="status" className="text-sm font-bold">This class or term isn’t available in your branch. Choose a new selection.</p>}
        <div className="grid gap-2 sm:grid-cols-3">
          <PeriodSelect label="Session" value={editing.sessionId} options={sessions} onChange={id => setDraft({ sessionId: id, termId: "", classId: "" })} />
          <PeriodSelect label="Term" value={editing.termId} options={choices} disabled={!editingSession} onChange={id => setDraft({ ...editing, termId: id, classId: "" })} />
          <PeriodSelect label="Class" value={editing.classId} options={classes} disabled={!editing.termId} onChange={id => setDraft({ ...editing, classId: id })} />
        </div>
        <div className="flex gap-2 border-t border-ui-border pt-3">
          <button type="submit" className={workspacePrimaryClass} disabled={!validDraft}>View class</button>
          {selection && <button type="button" className={workspaceControlClass} onClick={() => setDraft(null)}>Cancel</button>}
        </div>
      </form>
    </WorkspacePanel>
  </div>;

  return <div className={`${workspaceContentClass} rc-no-print`}>
    <PageHeader tone="first-bell" className="sm:!items-end" eyebrow={<span className="font-[family-name:var(--melo-font-mono)] text-[10px] uppercase tracking-[.13em]">Academics / Report Cards</span>}
      title={klass?.name ?? "Results & Report Cards"} description={[branchName, term?.name, session?.name].filter(Boolean).join(" · ")}
      actions={<>
        {selection && <button type="button" className={workspaceControlClass} onClick={() => setDraft(selection)}>Change class or term</button>}
        <details className="relative z-10">
          <summary className={`${workspaceControlClass} cursor-pointer`}>More options</summary>
          <div className="absolute right-0 top-full mt-1 grid w-max max-w-[calc(100vw-2rem)] gap-1 rounded-xl border border-ui-border bg-ui-surface p-1.5 shadow-lg">
            <Link className={`${workspaceControlClass} justify-start`} href={`/assessments/report-card-extras?${new URLSearchParams({ schoolId, ...selection })}`}>Term defaults &amp; remarks</Link>
            <Link className={`${workspaceControlClass} justify-start`} href={`${reportPath}/release?${new URLSearchParams({ schoolId, releaseKind, ...(mode === "graded" ? selection : null) })}`}>Release history &amp; settings</Link>
          </div>
        </details>
      </>} />
    {selection && klass && term && session && <ClassWorkspaceContext tabsOnly selection={{ schoolId, ...selection }}
      className={klass.name} termName={term.name} sessionName={session.name} />}
    {selection && klass && <>
      {mode === undefined ? <p role="status" className="px-2 py-4 text-sm text-ui-fg-muted">Checking report type…</p>
        : mode === "graded" ? <GradedClassRoster key={`${selection.sessionId}:${selection.termId}:${selection.classId}:${releaseKind}`} schoolId={schoolId} selection={selection} releaseKind={releaseKind}
          className={klass.name} students={students} matches={matches} studentHref={studentHref} onOpenStudent={openStudent} canCertify={canCertify} toolbar={tools}>
          <ReportStudentList students={students} matches={matches} studentHref={studentHref} onOpenStudent={openStudent} toolbar={tools} />
        </GradedClassRoster> : <ReportStudentList students={students} matches={matches} studentHref={studentHref} onOpenStudent={openStudent} toolbar={tools} narrative />}
      {drawer && drawer.key === scopeKey && <StudentQuickDrawer context="reports" contextClassName={klass.name} schoolId={schoolId} studentId={drawer.studentId}
        initialPeriod={selection} report={{ href: drawer.href, releaseKind }} onClose={() => setDrawer(undefined)} />}
    </>}
  </div>;
}

function ReportStudentList({ students, matches, studentHref, onOpenStudent, toolbar, narrative }: {
  toolbar: ReactNode; students: ReportCardBatchStudent[] | undefined; matches: (name: string, number: string) => boolean;
  studentHref: (studentId: string) => string; onOpenStudent: (id: string, href: string) => void; narrative?: boolean;
}) {
  const filtered = students?.filter(student => matches(student.studentName, student.admissionNumber));
  return <WorkspacePanel compact headingTone="hero" eyebrow="Class roster" title="Student reports" action={students && <span className="text-xs font-bold">{students.length} {students.length === 1 ? "student" : "students"}</span>}>
    {toolbar}
    {filtered?.length ? <ul>{filtered.map(student => <WorkspaceQueueRow key={student.studentId} title={<button type="button" aria-haspopup="dialog" className={`${workspaceIdentityLinkClass} min-h-11 text-left`}
      onClick={event => { event.currentTarget.focus(); onOpenStudent(student.studentId, studentHref(student.studentId)); }}>{student.studentName}</button>} detail={student.admissionNumber} status={null}
      action={<Link href={studentHref(student.studentId)} className={workspaceControlClass} aria-label={`Open report for ${student.studentName}`}>Open report</Link>} />)}</ul> : <div role="status" className="border-t border-ui-border p-3.5 text-sm text-ui-fg-muted">
      {!filtered ? "Loading students…" : students?.length ? "No students match your search." : <><p className="font-bold text-ui-fg">No students found</p>{narrative && <p>Use Print issued reports to check published reports for this class.</p>}</>}
    </div>}
  </WorkspacePanel>;
}
