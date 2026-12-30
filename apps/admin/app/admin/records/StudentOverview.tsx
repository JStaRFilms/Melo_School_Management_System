"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import { StatusBadge, WorkspacePanel, workspaceControlClass } from "@school/ui";
import { getAdminWorkspaceAccess } from "@school/shared";
import { useAuth } from "@/AuthProvider";
import { formatLifecycleEventType } from "@/components/lifecycle/LifecycleHistory";
import { studentWorkspaceHref } from "../../academic/students/student-workspace-links";
import { studentPeriodParams, type StudentPeriodSelection, type StudentScope } from "./student-record-scope";

const enrollment = api.functions.academic.studentEnrollment;
const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });

export function StudentOverview({ scope, selection, className, editorReturnTo }: { scope: StudentScope; selection: StudentPeriodSelection; className: string; editorReturnTo?: string }) {
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const profile = useQuery(enrollment.getStudentProfile, scope);
  const family = useQuery(enrollment.getFamilyRecordProfile, scope);
  const history = useQuery(enrollment.getStudentEnrollmentHistory, { ...scope, paginationOpts: { cursor: null, numItems: 8 } });
  const guardian = family?.parents.find(parent => parent.isPrimaryContact) ?? family?.parents[0];
  const params = { schoolId: scope.schoolId, ...studentPeriodParams({ ...selection, termId: selection.termId || undefined }), studentId: scope.studentId };
  const familyHref = studentWorkspaceHref("family", { ...params, returnTo: query ? `${pathname}?${query}` : pathname });
  const canOpenFamily = getAdminWorkspaceAccess(familyHref.split("?")[0], workspaceAccess, Boolean(selectedSchoolId)).state === "allowed";
  const details = [profile?.houseName && ["House", profile.houseName], profile?.dateOfBirth && ["Date of birth", date.format(profile.dateOfBirth)]];
  const guardianName = guardian?.name ?? profile?.guardianName;
  const phone = guardian ? guardian.phone : profile?.guardianPhone;
  const email = guardian?.email && !guardian.email.toLowerCase().endsWith(".local") ? guardian.email : null;
  return <WorkspacePanel title="Student and family" compact action={<Link className={workspaceControlClass} href={studentWorkspaceHref("editor", { ...params, returnTo: editorReturnTo })}>Edit student profile</Link>}>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))] gap-px border-t border-ui-border bg-ui-border">
      <section className="min-w-0 bg-ui-surface p-3.5" aria-label="Primary contact">
        <h3 className="text-xs font-extrabold text-ui-fg-muted">Primary contact</h3>
        {family === undefined || profile === undefined ? <p role="status" className="mt-1 text-sm">Loading contact details…</p> : <>
          {guardianName ? <p className="mt-1 break-words text-base font-extrabold">{guardianName}</p> : <p className="mt-1 text-sm">No guardian listed.</p>}
          {(guardian?.relationship || family.family) && <p className="break-words text-xs text-ui-fg-muted">{[guardian?.relationship, family.family?.name].filter(Boolean).join(" · ")}</p>}
          {(phone || email) && <dl className="mt-2 divide-y divide-ui-border">
            {phone && <CopyContact label="Phone" value={phone} />}
            {email && <CopyContact label="Email" value={email} />}
          </dl>}
          {guardian && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-ui-border pt-2 text-xs font-bold">
            <span>Guardian portal access</span>
            {guardian.portalState === "provisioned" ? <StatusBadge label="Enabled" tone="success" /> : <span className="text-ui-fg-muted">{guardian.portalState === "not_provisioned" ? "Not set up" : "Check portal access"}</span>}
          </div>}
          {family.family && canOpenFamily && <Link href={familyHref} className={`${workspaceControlClass} mt-2`}>View family record</Link>}
        </>}
      </section>
      <section className="min-w-0 bg-ui-surface p-3.5" aria-label="Class and enrollment history">
        <h3 className="text-sm font-extrabold">Class and enrollment history</h3>
        {profile?.enrollmentStatus === "active" && <p className="mt-2 text-sm font-bold">{className} <span className="text-xs font-normal text-ui-fg-muted">· Current class</span></p>}
        {!history ? <p role="status" className="mt-2 text-sm">Loading enrollment history…</p> : history.page.length ? <ul className="mt-1 divide-y divide-ui-border">
          {history.page.map(event => <li key={event._id} className="py-2 text-xs">
            <p className="font-bold">{[event.className, event.sessionName, event.termName].filter(Boolean).join(" · ") || "Enrollment record"}</p>
            <p className="text-ui-fg-muted">{event.type === "promote" ? "Promotion recorded" : formatLifecycleEventType(event.type)} · {date.format(event.recordedAt)}</p>
          </li>)}
        </ul> : <p className="mt-1 text-sm text-ui-fg-muted">No past enrollment records.</p>}
        {details.some(Boolean) && <dl className="mt-2 space-y-1.5 border-t border-ui-border pt-2 text-xs">
          {details.map(row => row && <div key={row[0]} className="flex justify-between gap-2"><dt className="text-ui-fg-muted">{row[0]}</dt><dd className="font-bold">{row[1]}</dd></div>)}
        </dl>}
      </section>
    </div>
  </WorkspacePanel>;
}

function CopyContact({ label, value }: { label: "Phone" | "Email"; value: string }) {
  const [message, setMessage] = useState("");
  return <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
    <div className="min-w-0"><dt className="text-ui-fg-muted">{label}</dt><dd className="break-all font-bold">{value}</dd></div>
    <button type="button" className={workspaceControlClass} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setMessage(`${label} copied.`); }
      catch { setMessage(`Couldn’t copy ${label.toLowerCase()}.`); }
    }}>Copy {label.toLowerCase()}</button>
    {message && <p role="status" className="w-full text-ui-fg-muted">{message}</p>}
  </div>;
}
