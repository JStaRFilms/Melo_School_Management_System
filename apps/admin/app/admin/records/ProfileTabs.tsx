"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { MetricCard, workspaceControlClass } from "@school/ui";
import { formatBillingMinor } from "../../billing/utils";
import { CollectionsReadBoundary, useCollectionsSummary, type CollectionsScope } from "../../billing/collections/collections-data";
import { recordProfileHref } from "@/admin-record-links";

const academic = api.functions.academic;
export type ClassPeriod = { schoolId: Id<"schools">; classId: Id<"classes">; sessionId: Id<"academicSessions">; termId: Id<"academicTerms"> };

export function ProfileFees({ period }: { period: ClassPeriod }) {
  const terms = useQuery(api.functions.billingCollections.listCollectionTerms, { schoolId: period.schoolId });
  if (!terms) return <p role="status">Loading fees…</p>;
  if (!terms.terms.some(term => term.sessionId === period.sessionId && term.termId === period.termId)) return <p>Fees aren’t available for this term.</p>;
  return <CollectionsReadBoundary key={JSON.stringify(period)} fallback={retry => <p role="alert">Couldn’t load fees. <button className={workspaceControlClass} onClick={retry}>Try again</button></p>}>
    <FeeSummary scope={{ schoolId: period.schoolId, sessionId: period.sessionId, termId: period.termId, currency: terms.currency }} classId={period.classId} />
  </CollectionsReadBoundary>;
}

function FeeSummary({ scope, classId }: { scope: CollectionsScope; classId: Id<"classes"> }) {
  const summary = useCollectionsSummary(scope, classId);
  if (!summary) return <p role="status">Loading fees…</p>;
  const totals = summary.classes.find(row => row.classId === classId);
  return totals ? <div className="grid gap-2 sm:grid-cols-3">
    {([["Billed", totals.expectedMinor], ["Collected", totals.collectedMinor], ["Due", totals.unpaidMinor]] as const).map(([label, amount]) =>
      <MetricCard key={label} label={label} value={formatBillingMinor(amount, scope.currency)} />)}
  </div> : <p>No issued invoices for this term.</p>;
}

export function ProfileResults({ period }: { period: ClassPeriod }) {
  const href = `/assessments/report-cards?${new URLSearchParams(period)}`;
  return <p><Link className={workspaceControlClass} href={href}>Open class reports</Link></p>;
}

export function ClassAttendance({ period }: { period: ClassPeriod }) {
  const settings = useQuery(academic.reportCardTermSettings.getTermReportCardSettings, { schoolId: period.schoolId, termId: period.termId });
  if (!settings) return <p role="status">Loading attendance settings…</p>;
  const days = settings.groups.find(group => group.classIds.includes(period.classId))?.timesSchoolOpened ?? settings.defaultTimesSchoolOpened;
  return <p>{days === null ? "No school days set in report-card settings for this term." : `${days} school days set in report-card settings. This is not a class attendance count.`}</p>;
}

export function ProfileRoster({ schoolId, classId, sessionId, termId }: Omit<ClassPeriod, "termId"> & { termId?: Id<"academicTerms"> }) {
  const roster = useQuery(academic.studentEnrollment.getClassStudentSubjectMatrix, { schoolId, classId, sessionId });
  return <>
    {!roster ? <p role="status">Loading roster…</p> : roster.students.length === 0 ? <p>No students in this class for the selected session.</p> : <ul className="divide-y divide-ui-border">
      {roster.students.map(student => <li key={student._id}>
        <Link className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 font-semibold text-ui-accent-fg hover:underline" href={recordProfileHref("student", { schoolId, studentId: student._id, classId, sessionId, ...(termId ? { termId } : {}) })}>
          {student.studentName}<span className="text-xs text-ui-fg-muted">{student.admissionNumber}</span>
        </Link>
      </li>)}
    </ul>}
  </>;
}
