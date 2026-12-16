"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, hasAdminRouteCapability, hasEffectiveCapability } from "@school/shared";
import { PageHeader, workspaceContentClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { ClassWorkspaceContext, isDifferentClassBranch, UnavailableClassSelection } from "@/ClassWorkspaceContext";
import { studentWorkspaceHref } from "../students/student-workspace-links";
import { ClassList, type ClassRow } from "./components/ClassList";
import { ArchiveClassDialog, FormTeacherDialog } from "./components/ClassDialogs";
import { ClassDetailsDialog } from "./components/ClassDetailsDialog";

const setup = api.functions.academic.academicSetup;
const archivesPath = "/academic/archived-records";

type Panel = { kind: "add" } | { kind: "edit" | "teacher" | "archive"; row: ClassRow };

export default function ClassesPage() {
  return <Suspense fallback={<p role="status">Loading classes…</p>}><ClassesSelection /></Suspense>;
}

function ClassesSelection() {
  const params = useSearchParams();
  const { activeBranchId: schoolId } = useActiveBranch();
  if (!schoolId) return null;
  if (isDifferentClassBranch(params, schoolId)) return <UnavailableClassSelection href="/academic/classes" />;
  const classId = params.get("classId"), sessionId = params.get("sessionId"), termId = params.get("termId");
  return <ClassesWorkspace key={JSON.stringify([schoolId, classId, sessionId, termId])} schoolId={schoolId} initialClass={classId} initialSession={sessionId} initialTerm={termId} />;
}

function ClassesWorkspace({ schoolId, initialClass, initialSession, initialTerm }: {
  schoolId: Id<"schools">; initialClass: string | null; initialSession: string | null; initialTerm: string | null;
}) {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const canListTeachers = hasEffectiveCapability(workspaceAccess, "staff.list.view");
  const canAssignSubjects = hasEffectiveCapability(workspaceAccess, "staff.assignments.manage");
  const canSeeFormTeachers = canListTeachers || canAssignSubjects;
  const canOpenRoster = hasAdminRouteCapability("/academic/students", workspaceAccess);
  const [sessionChoice, setSessionChoice] = useState(initialSession);
  const [termChoice, setTermChoice] = useState(initialTerm);
  const [linkedClass, setLinkedClass] = useState(initialClass);
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);

  const sessions = useQuery(setup.listSessions, { schoolId });
  const session = sessionChoice === null ? sessions?.find(row => row.isActive) ?? sessions?.[0]
    : sessions?.find(row => row._id === sessionChoice);
  const terms = useQuery(api.functions.academic.adminSelectors.getTermsBySession, session
    ? { schoolId, sessionId: session._id, excludeArchived: true } : "skip");
  const sessionTerms = useQuery(setup.listTermsBySession, session && termChoice === null && (terms?.length ?? 0) > 1
    ? { schoolId, sessionId: session._id } : "skip");
  const activeTerm = sessionTerms?.find(row => row.isActive);
  const term = termChoice === null ? terms?.find(row => row.id === activeTerm?._id) ?? terms?.[0]
    : terms?.find(row => row.id === termChoice);
  const classes = useQuery(setup.listClasses, !sessions || (sessionChoice !== null && !session) ? "skip"
    : { schoolId, sessionId: session?._id });
  const currentClass = classes?.find(row => row._id === linkedClass);
  const closePanel = () => setPanel(null);

  if ((sessionChoice !== null && sessions && !session) || (linkedClass !== null && classes && !currentClass) ||
    (termChoice !== null && ((terms && !term) || (sessions && !session)))) {
    return <UnavailableClassSelection href="/academic/classes" />;
  }
  if (!sessions || (termChoice !== null && !term)) return <p className={workspaceContentClass} role="status">Loading classes…</p>;

  const rosterHref = (row: ClassRow, target = session) => canOpenRoster && target
    ? studentWorkspaceHref("students", { schoolId, classId: row._id, sessionId: target._id, termId: target._id === session?._id ? term?.id : undefined }) : undefined;
  const branchName = workspaceAccess?.state === "ready" ? workspaceAccess.branch.name : undefined;

  return <div className={workspaceContentClass}>
    <PageHeader tone="first-bell" className="sm:items-end" eyebrow="Academics / Class setup" title="Classes" description={branchName}
      actions={<button type="button" className={workspacePrimaryClass} disabled={!classes} onClick={() => setPanel({ kind: "add" })}>
        <Plus size={16} aria-hidden="true" /> Add class
      </button>} />
    <div className="flex flex-wrap items-end gap-2.5 text-xs font-bold">
      {session ? <label className="grid w-full max-w-64 gap-1 sm:w-44">Session
        <select className={workspaceInputClass} value={session._id} onChange={event => {
          setSessionChoice(event.target.value);
          setTermChoice(null);
          setLinkedClass(null);
        }}>
          {sessions?.map(row => <option key={row._id} value={row._id}>{row.name}</option>)}
        </select>
      </label> : <p className="w-full text-ui-fg-muted">Add a session before assigning form teachers.</p>}
      <label className="grid w-full max-w-sm gap-1 sm:flex-1">Find a class
        <input type="search" className={workspaceInputClass} value={search} onChange={event => setSearch(event.target.value)}
          placeholder={canSeeFormTeachers ? "Search by class, arm or teacher" : "Search by class or arm"} />
      </label>
      {terms && terms.length > 1 && currentClass && <label className="grid w-full max-w-64 gap-1 sm:w-44">Term for links
        <select className={workspaceInputClass} value={term?.id ?? ""} onChange={event => setTermChoice(event.target.value)}>
          {terms.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>}
      {session?.isActive && <p className="ml-auto pb-2 text-ui-fg-muted">Current session</p>}
    </div>
    {currentClass && session && term && <ClassWorkspaceContext tabsOnly
      selection={{ schoolId, classId: currentClass._id, sessionId: session._id, termId: term.id }}
      className={currentClass.name} termName={term.name} sessionName={session.name} />}
    {classes ? <ClassList classes={classes} search={search} hasSession={Boolean(session)} currentSession={Boolean(session?.isActive)}
      canSeeFormTeachers={canSeeFormTeachers} canSeeLearners={canOpenRoster} canListTeachers={canListTeachers}
      rosterHref={rosterHref} highlighted={currentClass?._id}
      onEdit={row => setPanel({ kind: "edit", row })} onTeacher={row => setPanel({ kind: "teacher", row })}
      onArchive={row => setPanel({ kind: "archive", row })} /> : <p role="status" className="text-sm text-ui-fg-muted">Loading classes…</p>}
    {getAdminWorkspaceAccess(archivesPath, workspaceAccess, Boolean(selectedSchoolId)).state === "allowed" && <Link href={archivesPath} className="w-fit py-2 text-xs font-bold text-ui-accent-fg hover:underline">Archived records</Link>}
    {panel?.kind === "add" && <ClassDetailsDialog schoolId={schoolId} branchName={branchName} session={session}
      canListTeachers={canListTeachers} canAssignSubjects={canAssignSubjects} onClose={closePanel} />}
    {panel?.kind === "edit" && <ClassDetailsDialog schoolId={schoolId} branchName={branchName} session={session}
      row={panel.row} canListTeachers={canListTeachers} canAssignSubjects={canAssignSubjects} onClose={closePanel}
      onTeacher={session && canListTeachers ? () => setPanel({ kind: "teacher", row: panel.row }) : undefined} />}
    {panel?.kind === "teacher" && session && canListTeachers && <FormTeacherDialog schoolId={schoolId} session={session}
      row={panel.row} onClose={closePanel} />}
    {panel?.kind === "archive" && <ArchiveClassDialog schoolId={schoolId} row={panel.row}
      rosterUrl={rosterHref(panel.row, sessions?.find(row => row.isActive) ?? session)}
      onClose={closePanel} onArchived={() => { if (linkedClass === panel.row._id) setLinkedClass(null); closePanel(); }} />}
  </div>;
}
