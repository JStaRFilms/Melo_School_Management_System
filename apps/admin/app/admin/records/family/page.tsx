"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { getAdminWorkspaceAccess } from "@school/shared";
import { PageHeader, WorkspacePanel, workspaceContentClass, workspaceControlClass, workspaceIdentityLinkClass, workspaceInputClass } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { recordProfileHref } from "@/admin-record-links";
import { useAdminSections } from "@/AdminWorkspaceFrame";
import { isDifferentClassBranch } from "@/ClassWorkspaceContext";
import { QueryErrorBoundary } from "../../../academic/students/components/QueryErrorBoundary";
import { studentWorkspaceHref } from "../../../academic/students/student-workspace-links";
import { CollectionsReadBoundary } from "../../../billing/collections/collections-data";
import { formatBillingMinor } from "../../../billing/utils";

const enrollment = api.functions.academic.studentEnrollment;
type Family = FunctionReturnType<typeof enrollment.getFamilyRecordProfile>;
type BillingTerms = FunctionReturnType<typeof api.functions.billingCollections.listCollectionTerms>;
type FamilyLinks = {
  schoolId: Id<"schools">;
  sessionId?: string;
  termId?: string;
  canOpenStudent: boolean;
  canOpenClass: boolean;
};

// A single address only. Encode reserved characters so they cannot become mail headers.
const emailPattern = /^[a-z\d!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z\d!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/i;

const backLabels = new Map([
  ["/academic/students", "Back to students"],
  ["/billing/collections", "Back to collections"],
  ["/admin/records/student", "Back to student profile"],
  ["/academic/students/edit", "Back to student editor"],
]);

export default function FamilyPage() {
  return <div className={workspaceContentClass}>
    <Suspense fallback={<p role="status">Loading family…</p>}><FamilyRoute /></Suspense>
  </div>;
}

function FamilyRoute() {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const sections = useAdminSections();
  const pathname = usePathname();
  const params = useSearchParams();
  if (workspaceAccess?.state !== "ready") return <p role="status">Checking access…</p>;
  if (getAdminWorkspaceAccess(pathname, workspaceAccess, Boolean(selectedSchoolId)).state !== "allowed") {
    return <p>This family record isn’t available to your account.</p>;
  }
  const schoolId = workspaceAccess.branch.schoolId as Id<"schools">;
  if (isDifferentClassBranch(params, schoolId)) return <p>This family record isn’t in your selected branch.</p>;
  const studentId = params.get("studentId") as Id<"students"> | null;
  if (!studentId) return <p>Open a family from a student’s Parents & contacts section.</p>;
  const termId = params.get("termId") ?? undefined;
  const classId = params.get("classId");
  const sessionId = params.get("sessionId");
  const scope = { schoolId, studentId, ...(termId && { termId }), ...(classId && { classId }), ...(sessionId && { sessionId }) };
  const canViewFees = workspaceAccess.effectiveCapabilities.includes("finance.reports.view") &&
    sections.some(section => section.href === "/billing/collections");
  const canOpen = (path: string) => getAdminWorkspaceAccess(path, workspaceAccess, Boolean(selectedSchoolId)).state === "allowed";
  const fallback = recordProfileHref("student", scope);
  const requested = params.get("returnTo") ?? params.get("from");
  let back = canOpen("/admin/records/student") ? { href: fallback, label: "Back to student profile" } : undefined;
  if (requested && !/[#\\\s\p{Cc}]/u.test(requested)) {
    const path = requested.split("?")[0];
    const label = backLabels.get(path);
    const destination = new URLSearchParams(requested.slice(path.length + 1));
    if (label && canOpen(path) && (path !== "/billing/collections" || canViewFees) &&
      destination.getAll("schoolId").every(id => id === schoolId) && destination.getAll("studentId").every(id => id === studentId)) {
      // A path-only origin still needs the anchor student on detail pages.
      const href = path === "/academic/students/edit" && !destination.has("studentId") ? studentWorkspaceHref("editor", scope, "family")
        : path === "/admin/records/student" && !destination.has("studentId") ? fallback : requested;
      back = { href, label };
    }
  }
  return <QueryErrorBoundary key={`${schoolId}:${studentId}`} message="Couldn’t load this family record.">
    <FamilyRecord studentId={studentId} back={back} canViewFees={canViewFees} links={{
      schoolId, sessionId: sessionId ?? undefined, termId,
      canOpenStudent: canOpen("/admin/records/student"), canOpenClass: canOpen("/academic/students"),
    }} />
  </QueryErrorBoundary>;
}

function FamilyStudentLinks({ child, links, showAdmissionNumber }: {
  child: Family["students"][number]; links: FamilyLinks; showAdmissionNumber?: boolean;
}) {
  const { schoolId, sessionId, termId, canOpenStudent, canOpenClass } = links;
  const scope = { schoolId, classId: child.classId, ...(sessionId && { sessionId }), ...(termId && { termId }) };
  return <div>
    <span className="font-semibold">{canOpenStudent
      ? <Link className={workspaceIdentityLinkClass} href={recordProfileHref("student", { ...scope, studentId: child._id })}>{child.studentName}</Link>
      : child.studentName}</span>
    <p className="text-ui-fg-muted">
      {showAdmissionNumber && `${child.admissionNumber} · `}
      {canOpenClass
        ? <Link className={workspaceIdentityLinkClass} href={studentWorkspaceHref("students", scope)}>{child.className}</Link>
        : child.className}
    </p>
  </div>;
}

function FamilyRecord({ studentId, back, canViewFees, links }: {
  studentId: Id<"students">; back?: { href: string; label: string }; canViewFees: boolean; links: FamilyLinks;
}) {
  const { schoolId } = links;
  // The explicit school read confirms the anchor before any same-school household data is requested.
  const student = useQuery(enrollment.getStudentProfile, { schoolId, studentId });
  const record = useQuery(enrollment.getFamilyRecordProfile, student ? { schoolId, studentId } : "skip");
  const [picked, setPicked] = useState<Family["parents"][number]["_id"]>();
  const guardian = record?.parents.find(parent => parent._id === picked) ?? record?.parents.find(parent => parent.isPrimaryContact) ?? record?.parents[0];
  if (!record) return <p role="status">Loading family…</p>;
  const email = guardian?.email.trim();
  const phone = guardian?.phone?.trim();
  const dialNumber = phone?.replace(/[\s\p{P}]/gu, "");
  return <>
    <PageHeader tone="first-bell" eyebrow="People / Family" title={record.family?.name ?? "Family"}
      description={student ? `Opened from ${student.displayName}` : undefined}
      actions={back && <Link href={back.href} className={workspaceControlClass}>{back.label}</Link>} />
    {record.family ? <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(230px,1fr)]">
      <div className="space-y-4">
        <WorkspacePanel title={guardian?.name ?? "Guardian details"} eyebrow={guardian ? "Selected guardian" : undefined}>
          {guardian ? <div className="space-y-3 p-4 text-sm">
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-ui-fg-muted">Email</dt><dd className="break-all font-semibold">
                {email && emailPattern.test(email)
                  ? <a className={workspaceIdentityLinkClass} href={`mailto:${encodeURIComponent(email).replace("%40", "@")}`}>{email}</a>
                  : email || "No email listed"}
              </dd></div>
              <div><dt className="text-ui-fg-muted">Phone</dt><dd className="font-semibold">
                {dialNumber && /^\+?\d+$/.test(dialNumber)
                  ? <a className={workspaceIdentityLinkClass} href={`tel:${dialNumber}`}>{phone}</a>
                  : phone || "No phone listed"}
              </dd></div>
              <div><dt className="text-ui-fg-muted">Relationship</dt><dd className="font-semibold">{guardian.relationship || "Not recorded"}</dd></div>
              {guardian.effectiveAddress && <div><dt className="text-ui-fg-muted">Contact address</dt><dd className="break-words font-semibold">{guardian.effectiveAddress}</dd></div>}
            </dl>
          </div> : <p className="p-4 text-sm text-ui-fg-muted">No guardians are linked to this family.</p>}
        </WorkspacePanel>
        <WorkspacePanel title="Linked students">
          <ul className="divide-y divide-ui-border px-4">
            {record.students.map(child => <li className="py-3 text-sm" key={child._id}>
              <FamilyStudentLinks child={child} links={links} showAdmissionNumber />
            </li>)}
          </ul>
        </WorkspacePanel>
        {canViewFees && <CollectionsReadBoundary fallback={() => <p role="alert">Couldn’t load family fee information.</p>}>
          <FamilyFees anchorStudentId={studentId} students={record.students} links={links} />
        </CollectionsReadBoundary>}
      </div>
      <WorkspacePanel title="Family members">
        {record.parents.length ? <ul className="divide-y divide-ui-border p-2">
          {record.parents.map(parent => <li key={parent._id}>
            <button type="button" aria-pressed={guardian?._id === parent._id} onClick={() => setPicked(parent._id)}
              className={`min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-ui-surface-subtle ${guardian?._id === parent._id ? "bg-[color:var(--melo-nav-selected)]" : ""}`}>
              <span className="block font-semibold">{parent.name}</span>
              <span className="text-ui-fg-muted">{[parent.relationship || "Guardian", parent.isPrimaryContact && "Primary contact"].filter(Boolean).join(" · ")}</span>
            </button>
          </li>)}
        </ul> : <p className="p-4 text-sm text-ui-fg-muted">No linked contacts.</p>}
      </WorkspacePanel>
    </div> : <p className="text-sm text-ui-fg-muted">This student isn’t linked to a family.</p>}
  </>;
}

function FamilyFees({ anchorStudentId, students, links }: {
  anchorStudentId: Id<"students">; students: Family["students"]; links: FamilyLinks;
}) {
  const { schoolId } = links;
  const periods = useQuery(api.functions.billingCollections.listCollectionTerms, { schoolId });
  const [picked, setPicked] = useState(links.termId);
  const term = picked ? periods?.terms.find(row => row.termId === picked) : periods?.terms.find(row => row.active) ?? periods?.terms[0];
  return <WorkspacePanel title="Fee balance by student" description={periods?.currency}>
    <div className="space-y-3 p-4 text-sm">
      {!periods ? <p role="status">Loading fee terms…</p> : periods.terms.length ? <>
        <label className="grid max-w-md gap-1 font-semibold">Fee term
          <select className={workspaceInputClass} value={term?.termId ?? ""} onChange={event => setPicked(event.currentTarget.value)}>
            {!term && <option value="" disabled>Choose an available term</option>}
            {periods.terms.map(row => <option key={row.termId} value={row.termId}>{row.termName} · {row.sessionName}</option>)}
          </select>
        </label>
        {term && <CollectionsReadBoundary key={`${schoolId}:${anchorStudentId}:${term.termId}:${periods.currency}`} fallback={() => <p role="alert">Couldn’t load family fee amounts.</p>}>
          <FamilyTermFeeRows anchorStudentId={anchorStudentId} term={term} currency={periods.currency} students={students} links={links} />
        </CollectionsReadBoundary>}
        {term && <p className="text-ui-fg-muted">These amounts cover fees issued for the selected term. They don’t show who paid.</p>}
      </> : <p>No fee terms are available.</p>}
    </div>
  </WorkspacePanel>;
}

function FamilyTermFeeRows({ anchorStudentId, term, currency, students, links }: {
  anchorStudentId: Id<"students">; term: BillingTerms["terms"][number]; currency: string; students: Family["students"]; links: FamilyLinks;
}) {
  const summary = useQuery(api.functions.billingCollections.getFamilyTermAppliedFees, {
    schoolId: links.schoolId, anchorStudentId, sessionId: term.sessionId, termId: term.termId, currency,
  });
  const byStudent = new Map(summary?.students.map(row => [row.studentId, row]));
  return <ul className="divide-y divide-ui-border">
    {students.map(child => {
      const totals = byStudent.get(child._id);
      return <li key={child._id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
        <FamilyStudentLinks child={child} links={{ ...links, sessionId: term.sessionId, termId: term.termId }} />
        {!summary ? <span role="status">Loading amounts…</span>
          : totals?.hasIssuedInvoices ? <div>
            <strong className="block">{formatBillingMinor(totals.outstandingMinor, summary.currency)} owed</strong>
            <span className="text-ui-fg-muted">{formatBillingMinor(totals.collectedMinor, summary.currency)} paid</span>
          </div> : <span className="text-ui-fg-muted">No issued fees in {summary.currency}</span>}
      </li>;
    })}
  </ul>;
}
