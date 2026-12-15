"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { isDifferentClassBranch } from "@/ClassWorkspaceContext";
import type { RecordKind } from "@/admin-record-links";
import { useAdminSections } from "@/AdminWorkspaceFrame";
import { ClassAttendance, ProfileFees, ProfileResults, ProfileRoster, StudentAttendance, type ClassPeriod } from "./ProfileTabs";
import { getProfileTab, getProfileTabs, profileHrefWith, profileTabLabels, reportReturnHref } from "./profile-scope";

const academic = api.functions.academic;
const labels = { student: "Student profile", class: "Class profile", staff: "Staff profile" };
const message = (text: string) => <p role="status" className="text-sm text-ui-fg-muted">{text}</p>;

export function RecordProfile({ kind }: { kind: RecordKind }) {
  return <div className={workspaceContentClass}><Suspense fallback={message("Loading profile…")}><RecordProfileContent kind={kind} /></Suspense></div>;
}

function RecordProfileContent({ kind }: { kind: RecordKind }) {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const { activeBranchId: schoolId } = useActiveBranch();
  const pathname = usePathname();
  const sections = useAdminSections();
  const params = useSearchParams();
  if (!schoolId || workspaceAccess?.state !== "ready") return message("Checking profile access…");
  if (getAdminWorkspaceAccess(pathname, workspaceAccess, Boolean(selectedSchoolId)).state !== "allowed") return message("This profile isn’t available to your account.");
  if (isDifferentClassBranch(params, schoolId)) return message("This profile belongs to another branch.");
  if (kind === "staff") {
    const recordId = params.get("membershipId") || params.get("userId");
    return recordId ? <StaffRecord key={`${schoolId}:${recordId}`} schoolId={schoolId} recordId={recordId as Id<"users"> | Id<"branchMemberships">} /> : message("Choose a staff member using Search.");
  }
  const canViewEnrollment = hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage");
  const canViewResults = hasEffectiveCapability(workspaceAccess, "academic.report_cards.preview");
  const tabs = getProfileTabs(kind, workspaceAccess).filter(tab => tab !== "fees" || sections.some(section => section.href === "/billing/collections"));
  return <AcademicRecord key={`${schoolId}:${kind}:${params.get("studentId") ?? params.get("classId")}`} {...{ kind, schoolId, tabs, canViewEnrollment, canViewResults }} />;
}

function StaffRecord({ schoolId, recordId }: { schoolId: Id<"schools">; recordId: Id<"users"> | Id<"branchMemberships"> }) {
  const profile = useQuery(api.functions.adminSearch.getAdminStaffRecord, { schoolId, recordId });
  if (profile === undefined) return message("Loading staff profile…");
  if (!profile) return message("This staff record isn’t available.");
  return <>
    <PageHeader tone="first-bell" eyebrow="People / Staff profile" title={profile.name} description={profile.title} />
    <WorkspacePanel title="Staff details" compact><dl className="px-3.5 pb-3.5 text-sm"><dt className="text-ui-fg-muted">Work email</dt><dd className="break-all font-semibold">{profile.email}</dd></dl></WorkspacePanel>
  </>;
}

function AcademicRecord({ kind, schoolId, tabs, canViewEnrollment, canViewResults }: {
  kind: "student" | "class"; schoolId: Id<"schools">; tabs: ReturnType<typeof getProfileTabs>; canViewEnrollment: boolean; canViewResults: boolean;
}) {
  const params = useSearchParams();
  const tab = getProfileTab(tabs, params.get("tab"));
  const studentId = kind === "student" ? params.get("studentId") as Id<"students"> | null : null;
  const requestedClass = params.get("classId") as Id<"classes"> | null;
  const requestedSession = params.get("sessionId") as Id<"academicSessions"> | null;
  const requestedTerm = params.get("termId") as Id<"academicTerms"> | null;
  const full = kind === "class" || canViewEnrollment;
  const student = useQuery(academic.studentEnrollment.getStudentProfile, studentId && canViewEnrollment ? { schoolId, studentId } : "skip");
  const classes = useQuery(academic.adminSelectors.getAllClasses, kind === "class" ? { schoolId } : "skip");
  const sessions = useQuery(academic.adminSelectors.getAdminSessions, full ? { schoolId } : "skip");
  const session = sessions?.find(item => item.id === (requestedSession ?? student?.activeSessionId ?? sessions[0]?.id));
  const terms = useQuery(academic.adminSelectors.getTermsBySession, session ? { schoolId, sessionId: session.id as Id<"academicSessions"> } : "skip");
  const term = terms?.find(item => item.id === (requestedTerm ?? terms.at(-1)?.id));
  const classId = (kind === "class" ? classes?.find(item => item.id === requestedClass)?.id : requestedClass ?? student?.classId) as Id<"classes"> | undefined;
  const sessionId = full ? session?.id as Id<"academicSessions"> | undefined : requestedSession;
  const termId = full ? term?.id as Id<"academicTerms"> | undefined : requestedTerm;
  const period = classId && sessionId && termId ? { schoolId, classId, sessionId, termId } : undefined;
  const report = useQuery(academic.reportCards.getStudentReportCard, !full && canViewResults && studentId && period ? { ...period, studentId } : "skip");
  const name = kind === "class" ? classes?.find(item => item.id === classId)?.name : student?.displayName ?? report?.student.displayName ?? report?.student.name;
  if (!name) {
    const loading = kind === "class" ? requestedClass && !classes : studentId && (full ? student === undefined : period && report === undefined);
    return message(loading ? "Loading profile…" : `Choose a ${kind} record using Search, or open a profile from a report.`);
  }
  const back = reportReturnHref(params.get("returnTo"));
  const className = kind === "student" ? (requestedClass && requestedClass !== student?.classId ? report?.className : student?.className) : undefined;
  const details = [kind === "student" ? student?.admissionNumber ?? report?.student.admissionNumber : undefined, className,
    term?.name ?? report?.termName, session?.name ?? report?.sessionName].filter(Boolean).join(" · ");
  const stableScope = { classId, sessionId: sessionId ?? requestedSession ?? undefined, termId: termId ?? requestedTerm ?? undefined };
  let content: ReactNode;
  if (tab === "overview") content = <><p>{details || "No academic period selected."}</p>{student?.enrollmentStatus && <p className="mt-1 text-ui-fg-muted">Enrollment: {student.enrollmentStatus.replaceAll("_", " ")}</p>}</>;
  else if (tab === "roster" && classId && sessionId) content = <ProfileRoster {...{ schoolId, classId, sessionId }} termId={termId ?? undefined} />;
  else if (!period) content = message(full && (sessions === undefined || (session && terms === undefined)) ? "Loading academic periods…" : "Choose an available academic session and term.");
  else content = <PeriodPanel tab={tab} period={period} studentId={studentId ?? undefined} />;
  return <>
    {back && <Link href={back} className={`${workspaceControlClass} justify-self-start`}><ArrowLeft size={14} aria-hidden="true" /> Back to report</Link>}
    <PageHeader tone="first-bell" eyebrow={kind === "student" ? "People / Student profile" : "Academics / Class profile"} title={name} description={details || labels[kind]} />
    {sessions && sessions.length > 0 && <div className="flex flex-wrap gap-2 text-sm">
      <label className="flex min-w-0 flex-col gap-1 font-semibold">Session
        <select value={sessionId ?? ""} className={workspaceControlClass} onChange={event => window.history.replaceState(null, "", profileHrefWith(params, { sessionId: event.target.value, termId: undefined, classId: kind === "student" ? student?.classId : classId }))}>
          <option value="" disabled>Choose a session</option>{sessions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {terms && terms.length > 0 && <label className="flex min-w-0 flex-col gap-1 font-semibold">Term
        <select value={termId ?? ""} className={workspaceControlClass} onChange={event => window.history.replaceState(null, "", profileHrefWith(params, { ...stableScope, termId: event.target.value }))}>
          <option value="" disabled>Choose a term</option>{terms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
    </div>}
    <nav className="flex flex-wrap gap-2" aria-label="Profile sections">{tabs.map(item =>
      <Link key={item} aria-current={tab === item ? "page" : undefined} href={profileHrefWith(params, { ...stableScope, tab: item })} scroll={false}
        className={`${workspaceControlClass} ${tab === item ? "border-ui-accent-fg bg-ui-surface-subtle" : ""}`}>{profileTabLabels[item]}</Link>)}</nav>
    <WorkspacePanel title={tab === "overview" ? "Record details" : profileTabLabels[tab]} compact><div className="px-3.5 pb-3.5 text-sm">{content}</div></WorkspacePanel>
  </>;
}

function PeriodPanel({ tab, period, studentId }: { tab: ReturnType<typeof getProfileTab>; period: ClassPeriod; studentId?: Id<"students"> }) {
  switch (tab) {
    case "fees": return <ProfileFees period={period} studentId={studentId} />;
    case "results": return <ProfileResults period={period} studentId={studentId} />;
    case "attendance": return studentId ? <StudentAttendance period={period} studentId={studentId} /> : <ClassAttendance period={period} />;
  }
}
