"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useConvexAuth, useQuery } from "convex/react";
import type { Id } from "@school/convex/_generated/dataModel";
import { api } from "@school/convex/_generated/api";
import { PageHeader, WorkspacePanel } from "@school/ui";
import { useAuth } from "@/AuthProvider";
import { EmailChoices } from "./EmailChoices";

const preferences = api.functions.guardianBillingEmail;

export default function SettingsPage() {
  const { session } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const searchParams = useSearchParams();
  const selectedSchool = searchParams.get("schoolId");
  const studentId = searchParams.get("studentId");
  const sessionId = session?.session.id;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 text-ui-fg sm:px-6 sm:py-8">
      <PageHeader tone="first-bell" eyebrow="Settings" title="Email preferences" description="Choose which billing emails you receive from your school." />
      {sessionId && isAuthenticated ? <SchoolChoices key={`${session?.user.id}:${sessionId}:${selectedSchool}:${studentId}`} initialSchool={selectedSchool} studentId={studentId} /> :
        <p role="status" className="text-sm text-ui-fg-muted">Loading your email preferences…</p>}
    </div>
  );
}

function SchoolChoices({ initialSchool, studentId }: { initialSchool: string | null; studentId: string | null }) {
  const schools = useQuery(preferences.listOwnBillingEmailSchools, { studentId: studentId ?? undefined });
  const [selected, setSelected] = useState<Id<"schools">>();
  const school = schools?.find(entry => entry.schoolId === (selected ?? initialSchool)) ??
    schools?.find(entry => studentId && entry.billingStudentId === studentId) ??
    schools?.find(entry => entry.isDefaultBranch) ?? schools?.[0];
  if (!schools) return <p role="status" className="text-sm text-ui-fg-muted">Loading your schools…</p>;
  if (!school) return <p className="text-sm text-ui-fg-muted">Email preferences are available to linked guardians with an active school account.</p>;
  return <>
    <WorkspacePanel title="School">
      <div className="space-y-2 px-4 py-3 sm:px-5">
        {schools.length > 1 ? <select aria-label="School" value={school.schoolId} onChange={event => {
          const next = schools.find(entry => entry.schoolId === event.target.value);
          if (next) setSelected(next.schoolId);
        }} className="min-h-11 max-w-full rounded-lg border border-ui-border bg-ui-surface px-3 text-sm text-ui-fg">
          {schools.map(entry => <option key={entry.schoolId} value={entry.schoolId}>{entry.name}</option>)}
        </select> : <p className="text-sm font-semibold">{school.name}</p>}
        <p className="text-sm text-ui-fg-muted">These choices apply to you and all children linked to you at this school. They don’t change another guardian’s choices or any other school.</p>
      </div>
    </WorkspacePanel>
    <EmailChoices key={school.schoolId} school={school} />
    <p className="text-sm text-ui-fg-muted">Bills and receipts stay in {school.billingStudentId
      ? <Link href={`/billing?studentId=${encodeURIComponent(school.billingStudentId)}`} className="font-semibold text-ui-accent-fg underline">Billing</Link>
      : "Billing"}. These choices don’t change report, calendar, account or security emails.</p>
  </>;
}
