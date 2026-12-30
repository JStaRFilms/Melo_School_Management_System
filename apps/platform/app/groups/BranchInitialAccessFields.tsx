"use client";

import { usePaginatedQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatBranchName } from "@school/shared";
import { PlatformPrivateFields, PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { workspaceControlClass, workspaceInputClass } from "@school/ui";
import { groupFieldClass, groupHintClass, groups, type GroupOverview } from "./group-ui";

type ExistingAccess = Extract<FunctionArgs<typeof groups.createGroupBranch>["initialAccess"], { kind: "existing_staff" }>;
type AdminArgs = FunctionArgs<typeof groups.createGroupBranchWithNewAdmin>;
type Candidate = FunctionReturnType<typeof groups.listGroupBranchCreationCandidates>["page"][number];

export type InitialAccess =
  | { kind: "proprietor_only" }
  | { kind: "existing_staff"; sourceSchoolId?: Id<"schools">; staff?: Candidate; role: ExistingAccess["role"]; startingAuthority?: ExistingAccess["startingAuthority"]; displayTitle: string }
  | { kind: "new_admin"; adminName: string; adminEmail: string; temporaryPassword: string; startingAuthority: NonNullable<AdminArgs["startingAuthority"]>; displayTitle: string };

const roles = [["admin", "Admin"], ["staff", "Staff"], ["teacher", "Teacher"]] as const satisfies readonly [ExistingAccess["role"], string][];
const authorities = [
  ["principal", "Principal"], ["primary_admin", "Primary Admin"], ["bursar", "Bursar"],
  ["exam_officer", "Exam Officer"], ["staff_administrator", "Staff Administrator"],
  ["academic_director", "Academic Director"], ["registrar", "Registrar"],
  ["classroom_teacher", "Classroom Teacher"], ["gate_security", "Gate Security"],
] as const satisfies readonly [NonNullable<ExistingAccess["startingAuthority"]>, string][];
const adminAuthorities = authorities.filter(([code]) => code === "principal" || code === "primary_admin");
const defaultAuthorities = { admin: "principal", staff: "staff_administrator", teacher: undefined } as const;

export function startingAuthorityLabel(access: Exclude<InitialAccess, { kind: "proprietor_only" }>) {
  const authority = access.startingAuthority ?? (access.kind === "existing_staff" ? defaultAuthorities[access.role] : undefined);
  return authorities.find(([code]) => code === authority)?.[1] ?? "No additional authority";
}

const choices = [
  ["proprietor_only", "Group proprietor only (for now)", "The proprietor can switch to the new campus. No extra account is created."],
  ["existing_staff", "Group proprietor + existing group staff", "Give someone from another campus access with their current login."],
  ["new_admin", "Group proprietor + new branch admin", "Create a separate login for a new administrator."],
] as const;

export default function BranchInitialAccessFields({ overview, access, onChange }: { overview: GroupOverview; access: InitialAccess; onChange: (access: InitialAccess) => void }) {
  const { enabled } = useStreamPrivacy();
  const candidates = usePaginatedQuery(groups.listGroupBranchCreationCandidates,
    access.kind === "existing_staff" && access.sourceSchoolId ? { groupId: overview.group._id, sourceSchoolId: access.sourceSchoolId } : "skip",
    { initialNumItems: 25 });
  const activeCampuses = overview.branches.filter((campus) => campus.status === "active");
  const sourceCampus = access.kind === "existing_staff" ? activeCampuses.find((campus) => campus.schoolId === access.sourceSchoolId) : undefined;

  function select(kind: InitialAccess["kind"]) {
    if (kind === "proprietor_only") onChange({ kind });
    if (kind === "existing_staff") onChange({ kind, role: "admin", displayTitle: "" });
    if (kind === "new_admin") onChange({ kind, adminName: "", adminEmail: "", temporaryPassword: "", startingAuthority: "principal", displayTitle: "" });
  }

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-base font-bold">2. Initial branch access</legend>
      {choices.map(([kind, label, hint]) => (
        <label key={kind} className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${access.kind === kind ? "border-ui-accent-fg bg-ui-surface-subtle" : "border-ui-border"}`}>
          <input type="radio" name="initialAccess" className="mt-0.5 accent-ui-accent" checked={access.kind === kind} onChange={() => select(kind)} />
          <span><strong>{label}</strong><span className={`mt-0.5 block ${groupHintClass}`}>{hint}</span></span>
        </label>
      ))}
      {access.kind === "existing_staff" && (
        <div className="space-y-3 rounded-lg border border-ui-border p-3">
          <label className={groupFieldClass}>Source campus
            <select required value={access.sourceSchoolId ?? ""} onChange={(event) => onChange({ ...access, sourceSchoolId: activeCampuses.find((campus) => campus.schoolId === event.target.value)?.schoolId, staff: undefined })} className={workspaceInputClass}>
              <option value="">Select a source campus</option>
              {activeCampuses.map((campus, index) => <option key={campus.schoolId} value={campus.schoolId}>{enabled ? `Campus ${index + 1}` : formatBranchName(campus, activeCampuses)}</option>)}
            </select>
          </label>
          {enabled && sourceCampus && <p className={groupHintClass}><PlatformRedactable id={`${sourceCampus.schoolId}:branch-access-source`} kind="name" value={formatBranchName(sourceCampus, activeCampuses)} /></p>}
          {access.sourceSchoolId && (
            <>
              <label className={groupFieldClass}>Staff member
                <select required value={access.staff?.personId ?? ""} onChange={(event) => onChange({ ...access, staff: candidates.results.find((candidate) => candidate.personId === event.target.value) })} className={workspaceInputClass}>
                  <option value="">{candidates.status === "LoadingFirstPage" ? "Loading eligible staff…" : "Select a staff member"}</option>
                  {candidates.results.map((candidate, index) => <option key={candidate.personId} value={candidate.personId}>{enabled ? `Staff member ${index + 1}` : `${candidate.name} · ${candidate.email}`}</option>)}
                </select>
              </label>
              {enabled && access.staff && <p className={groupHintClass}>
                <PlatformRedactable id={`${access.staff.personId}:branch-access-staff`} kind="name" value={access.staff.name} /> ·{" "}
                <PlatformRedactable id={`${access.staff.personId}:branch-access-staff`} kind="email" value={access.staff.email} />
              </p>}
              {candidates.status === "CanLoadMore" && <button type="button" className={workspaceControlClass} onClick={() => candidates.loadMore(25)}>Load more staff</button>}
              {candidates.status === "LoadingMore" && <p role="status" className={groupHintClass}>Loading more staff…</p>}
              {candidates.status === "Exhausted" && candidates.results.length === 0 && <p className={groupHintClass}>No eligible staff at this campus. Choose a different campus or access option.</p>}
            </>
          )}
          <label className={groupFieldClass}>Branch role
            <select value={access.role} onChange={(event) => {
              const role = roles.find(([code]) => code === event.target.value)?.[0];
              if (role) onChange({ ...access, role, startingAuthority: role !== "admin" && access.startingAuthority === "primary_admin" ? undefined : access.startingAuthority });
            }} className={workspaceInputClass}>
              {roles.map(([role, label]) => <option key={role} value={role}>{label}</option>)}
            </select>
          </label>
          <label className={groupFieldClass}>Starting authority
            <select value={access.startingAuthority ?? ""} onChange={(event) => onChange({ ...access, startingAuthority: authorities.find(([code]) => code === event.target.value)?.[0] })} className={workspaceInputClass}>
              <option value="">Role default ({startingAuthorityLabel({ ...access, startingAuthority: undefined })})</option>
              {authorities.map(([code, label]) => <option key={code} value={code} disabled={code === "primary_admin" && access.role !== "admin"}>{label}</option>)}
            </select>
          </label>
          <JobTitle value={access.displayTitle} onChange={(displayTitle) => onChange({ ...access, displayTitle })} />
        </div>
      )}
      {access.kind === "new_admin" && (
        <div className="space-y-3 rounded-lg border border-ui-border p-3">
          <PlatformPrivateFields label="administrator sign-in fields">
            <label className={groupFieldClass}>Full name<input required maxLength={120} value={access.adminName} onChange={(event) => onChange({ ...access, adminName: event.target.value })} className={workspaceInputClass} /></label>
            <label className={groupFieldClass}>Email<input required type="email" maxLength={254} autoComplete="off" value={access.adminEmail} onChange={(event) => onChange({ ...access, adminEmail: event.target.value })} className={workspaceInputClass} /></label>
            <label className={groupFieldClass}>Temporary password<input required type="password" autoComplete="new-password" value={access.temporaryPassword} onChange={(event) => onChange({ ...access, temporaryPassword: event.target.value })} className={workspaceInputClass} /></label>
            <p className={groupHintClass}>Use the current sign-in password rules. The password won’t appear in the review.</p>
          </PlatformPrivateFields>
          <label className={groupFieldClass}>Starting role
            <select value={access.startingAuthority} onChange={(event) => onChange({ ...access, startingAuthority: event.target.value === "primary_admin" ? "primary_admin" : "principal" })} className={workspaceInputClass}>
              {adminAuthorities.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <JobTitle value={access.displayTitle} onChange={(displayTitle) => onChange({ ...access, displayTitle })} />
        </div>
      )}
    </fieldset>
  );
}

function JobTitle({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <label className={groupFieldClass}>Job title (optional)<input maxLength={100} value={value} onChange={(event) => onChange(event.target.value)} className={workspaceInputClass} /></label>
      <p className={groupHintClass}>A job title does not change role permissions.</p>
    </div>
  );
}
