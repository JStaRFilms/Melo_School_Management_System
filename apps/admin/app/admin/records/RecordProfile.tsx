"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { isDifferentClassBranch } from "@/ClassWorkspaceContext";
import { recordProfileHref, type RecordKind } from "@/admin-record-links";
import { useAdminSections } from "@/AdminWorkspaceFrame";
import { ClassAttendance, ProfileFees, ProfileResults, ProfileRoster, type ClassPeriod } from "./ProfileTabs";
import { FullStudentRecord } from "./StudentQuickDrawer";
import { QuickStudentSearch } from "./QuickStudentSearch";
import { studentWorkspaceHref } from "../../academic/students/student-workspace-links";
import { getProfileTab, getProfileTabs, profileHrefWith, profileTabLabels, reportReturnHref } from "./profile-scope";

const academic = api.functions.academic;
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
  if (kind === "student") {
    const studentId = params.get("studentId") as Id<"students"> | null;
    if (!studentId) return <ChooseStudent key={schoolId} schoolId={schoolId} tab={params.get("tab") ?? "overview"}
      canBrowse={hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage")} />;
    const back = hasEffectiveCapability(workspaceAccess, "academic.report_cards.preview") ? reportReturnHref(params.get("returnTo")) : null;
    const releaseKind = back ? new URLSearchParams(back.split("?")[1]).get("releaseKind") : null;
    return <FullStudentRecord key={`${schoolId}:${studentId}`} schoolId={schoolId} studentId={studentId} initialTab={params.get("tab")} back={back}
      initialPeriod={{ sessionId: params.get("sessionId") ?? undefined, termId: params.get("termId") ?? undefined, classId: params.get("classId") ?? undefined }}
      report={back ? { href: back, releaseKind: releaseKind === "midterm_ca" ? releaseKind : undefined } : undefined} />;
  }
  const tabs = getProfileTabs(kind, workspaceAccess).filter(tab => tab !== "fees" || sections.some(section => section.href === "/billing/collections"));
  return <AcademicRecord key={`${schoolId}:${params.get("classId")}`} {...{ schoolId, tabs }} />;
}

function ChooseStudent({ schoolId, tab, canBrowse }: { schoolId: Id<"schools">; tab: string; canBrowse: boolean }) {
  const router = useRouter();
  return <>
    <PageHeader tone="first-bell" eyebrow="People / Student profile" title="Student profile" description="Find a student in this branch." />
    <div className="w-full max-w-[500px]">
      <WorkspacePanel compact title="Choose a student">
        <div className="grid gap-3 px-3.5 pb-3.5">
          <p className="text-sm text-ui-fg-muted">Search by name or admission number{canBrowse ? ", or browse by class." : "."}</p>
          <QuickStudentSearch schoolId={schoolId} onSelect={student => router.push(recordProfileHref("student", { studentId: student.studentId, tab }))} />
          {canBrowse && <Link className={`${workspacePrimaryClass} justify-self-start`} href={studentWorkspaceHref("students", {})}>Open Students overview</Link>}
        </div>
      </WorkspacePanel>
    </div>
  </>;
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

function AcademicRecord({ schoolId, tabs }: { schoolId: Id<"schools">; tabs: ReturnType<typeof getProfileTabs> }) {
  const params = useSearchParams();
  const tab = getProfileTab(tabs, params.get("tab"));
  const requestedClass = params.get("classId");
  const requestedSession = params.get("sessionId");
  const requestedTerm = params.get("termId");
  const classes = useQuery(academic.adminSelectors.getAllClasses, { schoolId });
  const sessions = useQuery(academic.adminSelectors.getAdminSessions, { schoolId });
  const session = sessions?.find(item => item.id === (requestedSession ?? sessions[0]?.id));
  const terms = useQuery(academic.adminSelectors.getTermsBySession, session ? { schoolId, sessionId: session.id as Id<"academicSessions"> } : "skip");
  const term = terms?.find(item => item.id === (requestedTerm ?? terms.at(-1)?.id));
  const klass = classes?.find(item => item.id === requestedClass);
  const classId = klass?.id as Id<"classes"> | undefined;
  const sessionId = session?.id as Id<"academicSessions"> | undefined;
  const termId = term?.id as Id<"academicTerms"> | undefined;
  const period = classId && sessionId && termId ? { schoolId, classId, sessionId, termId } : undefined;
  if (!klass) return message(requestedClass && !classes ? "Loading profile…" : "Choose a class using Search, or open a profile from a report.");
  const details = [term?.name, session?.name].filter(Boolean).join(" · ");
  const stableScope = { classId, sessionId: sessionId ?? requestedSession ?? undefined, termId: termId ?? requestedTerm ?? undefined };
  let content: ReactNode;
  if (tab === "overview") content = <p>{details || "No academic period selected."}</p>;
  else if (tab === "roster" && classId && sessionId) content = <ProfileRoster {...{ schoolId, classId, sessionId }} termId={termId} />;
  else if (!period) content = message(sessions === undefined || (session && terms === undefined) ? "Loading academic periods…" : "Choose an available academic session and term.");
  else content = <PeriodPanel tab={tab} period={period} />;
  const back = reportReturnHref(params.get("returnTo"));
  return <>
    {back && <Link href={back} className={`${workspaceControlClass} justify-self-start`}><ArrowLeft size={14} aria-hidden="true" /> Back to report</Link>}
    <PageHeader tone="first-bell" eyebrow="Academics / Class profile" title={klass.name} description={details || "Class profile"} />
    {sessions && sessions.length > 0 && <div className="flex flex-wrap gap-2 text-sm">
      <label className="flex min-w-0 flex-col gap-1 font-semibold">Session
        <select value={sessionId ?? ""} className={workspaceControlClass} onChange={event => window.history.replaceState(null, "", profileHrefWith(params, { sessionId: event.target.value, termId: undefined, classId }))}>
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

function PeriodPanel({ tab, period }: { tab: ReturnType<typeof getProfileTab>; period: ClassPeriod }) {
  switch (tab) {
    case "fees": return <ProfileFees period={period} />;
    case "results": return <ProfileResults period={period} />;
    case "attendance": return <ClassAttendance period={period} />;
  }
}
