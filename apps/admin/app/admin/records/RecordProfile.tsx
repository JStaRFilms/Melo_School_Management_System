"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess, hasEffectiveCapability } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspacePrimaryClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { useActiveBranch } from "@/useActiveBranch";
import { isDifferentClassBranch } from "@/ClassWorkspaceContext";
import { recordProfileHref, type RecordKind } from "@/admin-record-links";
import { FullStudentRecord } from "./StudentQuickDrawer";
import { QuickStudentSearch } from "./QuickStudentSearch";
import { studentWorkspaceHref } from "../../academic/students/student-workspace-links";
import { reportReturnHref } from "./profile-scope";

const message = (text: string) => <p role="status" className="text-sm text-ui-fg-muted">{text}</p>;

export function RecordProfile({ kind }: { kind: RecordKind }) {
  return <div className={workspaceContentClass}><Suspense fallback={message("Loading profile…")}><RecordProfileContent kind={kind} /></Suspense></div>;
}

function RecordProfileContent({ kind }: { kind: RecordKind }) {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const { activeBranchId: schoolId } = useActiveBranch();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!schoolId || workspaceAccess?.state !== "ready") return message("Checking profile access…");
  if (getAdminWorkspaceAccess(pathname, workspaceAccess, Boolean(selectedSchoolId)).state !== "allowed") return message("This profile isn’t available to your account.");
  if (isDifferentClassBranch(params, schoolId)) return message("This profile belongs to another branch.");
  if (kind === "staff") {
    const recordId = params.get("membershipId") || params.get("userId");
    return recordId ? <StaffRecord key={`${schoolId}:${recordId}`} schoolId={schoolId} recordId={recordId as Id<"users"> | Id<"branchMemberships">} /> : message("Choose a staff member using Search.");
  }
  const studentId = params.get("studentId") as Id<"students"> | null;
  if (!studentId) return <ChooseStudent key={schoolId} schoolId={schoolId} tab={params.get("tab") ?? "overview"}
    canBrowse={hasEffectiveCapability(workspaceAccess, "enrollment.intakes.manage")} />;
  const back = hasEffectiveCapability(workspaceAccess, "academic.report_cards.preview") ? reportReturnHref(params.get("returnTo")) : null;
  const releaseKind = back ? new URLSearchParams(back.split("?")[1]).get("releaseKind") : null;
  return <FullStudentRecord key={`${schoolId}:${studentId}`} schoolId={schoolId} studentId={studentId} initialTab={params.get("tab")} back={back}
    initialPeriod={{ sessionId: params.get("sessionId") ?? undefined, termId: params.get("termId") ?? undefined, classId: params.get("classId") ?? undefined }}
    report={back ? { href: back, releaseKind: releaseKind === "midterm_ca" ? releaseKind : undefined } : undefined} />;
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
