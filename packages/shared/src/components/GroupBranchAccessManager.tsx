"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { UserMinus, UserPlus } from "lucide-react";
import { formatBranchName } from "../branch-display";

export interface GroupBranchOption {
  schoolId: string;
  name: string;
  slug: string;
  branchLabel?: string;
  status: string;
}

export interface GroupStaffCandidate {
  personId: string;
  name: string;
  email: string;
  currentRole: "admin" | "teacher" | "staff";
  targetMembershipStatus: "suspended" | "archived" | null;
}

export interface GroupRoleTemplateOption {
  roleTemplateId: string;
  name: string;
  scope: "global" | "group" | "branch";
}

export interface GroupBranchStaffMember {
  personId: string;
  name: string;
  email: string;
  role: "admin" | "teacher" | "staff";
  displayTitle: string | null;
  isDefaultBranch: boolean;
  isProprietor: boolean;
  hasOtherBranch: boolean;
}

interface AssignmentInput {
  sourceSchoolId: string;
  targetSchoolId: string;
  personId: string;
  role: "admin" | "teacher" | "staff";
  roleTemplateId?: string;
  displayTitle?: string;
  confirmation: string;
}

interface RevocationInput {
  schoolId: string;
  personId: string;
  reason: string;
  confirmation: string;
}

interface Props {
  groupSlug: string;
  hideOptionIdentities?: boolean;
  renderIdentity?: (id: string, value: string, kind?: "email" | "name") => ReactNode;
  branches: GroupBranchOption[];
  candidates: GroupStaffCandidate[];
  roleTemplates: GroupRoleTemplateOption[];
  branchStaff: GroupBranchStaffMember[];
  candidatesLoading: boolean;
  branchStaffLoading: boolean;
  canLoadMoreCandidates: boolean;
  canLoadMoreStaff: boolean;
  pending: boolean;
  message?: { kind: "success" | "error"; text: string };
  onSelectionChange: (selection: {
    sourceSchoolId?: string;
    targetSchoolId?: string;
  }) => void;
  onAssign: (input: AssignmentInput) => Promise<boolean>;
  onRevoke: (input: RevocationInput) => Promise<boolean>;
  onLoadMoreCandidates: () => void;
  onLoadMoreStaff: () => void;
}

export function GroupBranchAccessManager({
  groupSlug,
  hideOptionIdentities = false,
  renderIdentity = (_id, value) => value,
  branches,
  candidates,
  roleTemplates,
  branchStaff,
  candidatesLoading,
  branchStaffLoading,
  canLoadMoreCandidates,
  canLoadMoreStaff,
  pending,
  message,
  onSelectionChange,
  onAssign,
  onRevoke,
  onLoadMoreCandidates,
  onLoadMoreStaff,
}: Props) {
  const confirmationId = useId();
  const [sourceSchoolId, setSourceSchoolId] = useState("");
  const [targetSchoolId, setTargetSchoolId] = useState("");
  const [personId, setPersonId] = useState("");
  const [role, setRole] = useState<"admin" | "teacher" | "staff">("admin");
  const [roleTemplateId, setRoleTemplateId] = useState("");
  const [displayTitle, setDisplayTitle] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [revokePersonId, setRevokePersonId] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeConfirmation, setRevokeConfirmation] = useState("");

  const targetBranch = branches.find(
    (branch) => branch.schoolId === targetSchoolId,
  );
  const selectedCandidate = candidates.find(
    (candidate) => candidate.personId === personId,
  );
  const selectedRevocation = branchStaff.find(
    (member) => member.personId === revokePersonId,
  );
  const sourceBranches = useMemo(
    () => branches.filter((branch) => branch.schoolId !== targetSchoolId),
    [branches, targetSchoolId],
  );

  const updateSelection = (nextSourceSchoolId: string, nextTargetSchoolId: string) => {
    setSourceSchoolId(nextSourceSchoolId);
    setTargetSchoolId(nextTargetSchoolId);
    onSelectionChange({
      sourceSchoolId: nextSourceSchoolId || undefined,
      targetSchoolId: nextTargetSchoolId || undefined,
    });
    setPersonId("");
    setRoleTemplateId("");
    setConfirmation("");
    setRevokePersonId("");
    setRevokeReason("");
    setRevokeConfirmation("");
  };

  return (
    <section className="rounded-xl border border-ui-border bg-ui-surface p-5">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-ui-surface-subtle p-2 text-ui-accent-fg">
          <UserPlus className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-semibold text-ui-fg">People &amp; branch access</h2>
          <p className="mt-1 text-sm text-ui-fg-muted">
            Give an existing group staff member access to another campus without
            creating a second login. Group links alone never grant tenant access.
          </p>
        </div>
      </div>

      {message && (
        <p
          role="status"
          className={`mt-4 rounded-lg border p-3 text-sm ${
            message.kind === "error"
              ? "border-status-error-border bg-status-error-bg text-status-error-fg"
              : "border-status-success-border bg-status-success-bg text-status-success-fg"
          }`}
        >
          {message.text}
        </p>
      )}

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-ui-fg">
          Existing campus
          <select
            value={sourceSchoolId}
            onChange={(event) =>
              updateSelection(event.target.value, targetSchoolId)
            }
            className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5 text-ui-fg"
          >
            <option value="">Select staff source</option>
            {sourceBranches.map((branch) => (
              <option key={branch.schoolId} value={branch.schoolId}>
                {hideOptionIdentities ? `Campus ${branches.indexOf(branch) + 1}` : formatBranchName(branch, branches)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-ui-fg">
          Destination campus
          <select
            value={targetSchoolId}
            onChange={(event) =>
              updateSelection(sourceSchoolId, event.target.value)
            }
            className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5 text-ui-fg"
          >
            <option value="">Select destination</option>
            {branches.map((branch) => (
              <option key={branch.schoolId} value={branch.schoolId}>
                {hideOptionIdentities ? `Campus ${branches.indexOf(branch) + 1}` : formatBranchName(branch, branches)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {sourceSchoolId && targetBranch && (
        <form
          className="mt-5 space-y-4 rounded-xl border border-ui-border bg-ui-surface-subtle p-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!selectedCandidate) return;
            const saved = await onAssign({
              sourceSchoolId,
              targetSchoolId,
              personId: selectedCandidate.personId,
              role,
              roleTemplateId: roleTemplateId || undefined,
              displayTitle: displayTitle.trim() || undefined,
              confirmation,
            });
            if (saved) {
              setPersonId("");
              setRoleTemplateId("");
              setDisplayTitle("");
              setConfirmation("");
            }
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-ui-fg">
              Existing group member
              <select
                required
                value={personId}
                onChange={(event) => setPersonId(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5"
              >
                <option value="">
                  {candidatesLoading ? "Loading staff…" : "Select a person"}
                </option>
                {candidates.map((candidate, index) => (
                  <option key={candidate.personId} value={candidate.personId}>
                    {hideOptionIdentities ? `Staff member ${index + 1}` : candidate.name} · {candidate.currentRole}
                    {candidate.targetMembershipStatus ? " · reactivate" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium text-ui-fg">
              Branch account type
              <select
                value={role}
                onChange={(event) =>
                  setRole(event.target.value as "admin" | "teacher" | "staff")
                }
                className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5"
              >
                <option value="admin">Administrator</option>
                <option value="staff">Staff</option>
                <option value="teacher">Teacher</option>
              </select>
            </label>
            <label className="text-sm font-medium text-ui-fg">
              Permission role
              <select
                value={roleTemplateId}
                onChange={(event) => setRoleTemplateId(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5"
              >
                <option value="">
                  {role === "admin"
                    ? "Default Principal permissions"
                    : role === "staff"
                      ? "Default Staff Administrator permissions"
                      : "Teacher access only"}
                </option>
                {roleTemplates.map((template) => (
                  <option
                    key={template.roleTemplateId}
                    value={template.roleTemplateId}
                  >
                    {template.name} · {template.scope}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium text-ui-fg">
              Display title (optional)
              <input
                maxLength={100}
                value={displayTitle}
                onChange={(event) => setDisplayTitle(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5"
                placeholder="e.g. Ruga Branch Administrator"
              />
            </label>
          </div>
          {selectedCandidate && (
            <p className="text-xs text-ui-fg-muted">
              Assigning {renderIdentity(`${selectedCandidate.personId}:assignment`, selectedCandidate.name)} ({renderIdentity(`${selectedCandidate.personId}:assignment`, selectedCandidate.email, "email")}) to
              {" "}{renderIdentity(`${targetBranch.schoolId}:assignment`, formatBranchName(targetBranch, branches))}. Their existing login remains unchanged.
            </p>
          )}
          <div className="block text-sm font-medium text-ui-fg">
            <div id={`${confirmationId}-grant`}>Type <span className="font-mono">{renderIdentity(`${targetBranch.schoolId}:grant-confirmation`, targetBranch.slug)}</span> to confirm</div>
            <input
              required
              aria-labelledby={`${confirmationId}-grant`}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              className="mt-1 w-full rounded-lg border border-ui-border bg-ui-surface p-2.5 font-mono"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={
                pending ||
                !selectedCandidate ||
                confirmation !== targetBranch.slug
              }
              className="rounded-lg bg-ui-accent px-4 py-2 text-sm font-semibold text-ui-accent-contrast disabled:opacity-50"
            >
              {pending ? "Saving…" : "Grant branch access"}
            </button>
            {canLoadMoreCandidates && (
              <button type="button" onClick={onLoadMoreCandidates} className="text-sm underline">
                Load more candidates
              </button>
            )}
          </div>
        </form>
      )}

      {targetBranch && (
        <div className="mt-6 border-t border-ui-border pt-5">
          <h3 className="text-sm font-semibold text-ui-fg">
            Active staff in {renderIdentity(`${targetBranch.schoolId}:active-staff`, formatBranchName(targetBranch, branches))}
          </h3>
          {branchStaffLoading ? (
            <p className="mt-3 text-sm text-ui-fg-muted">Loading branch staff…</p>
          ) : branchStaff.length === 0 ? (
            <p className="mt-3 text-sm text-ui-fg-muted">No active staff found.</p>
          ) : (
            <ul className="mt-3 divide-y rounded-lg border border-ui-border">
              {branchStaff.map((member) => (
                <li key={member.personId} className="p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-ui-fg">{renderIdentity(`${member.personId}:branch-staff`, member.name)}</p>
                      <p className="text-xs text-ui-fg-muted">
                        {renderIdentity(`${member.personId}:branch-staff`, member.email, "email")} · {member.displayTitle ?? member.role}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={
                        member.isProprietor ||
                        member.isDefaultBranch ||
                        !member.hasOtherBranch
                      }
                      onClick={() => setRevokePersonId(member.personId)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-status-error-fg disabled:text-ui-fg-muted"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {canLoadMoreStaff && (
            <button type="button" onClick={onLoadMoreStaff} className="mt-3 text-sm underline">
              Load more staff
            </button>
          )}
        </div>
      )}

      {selectedRevocation && targetBranch && (
        <form
          className="mt-4 space-y-3 rounded-xl border border-status-error-border bg-status-error-bg p-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const revoked = await onRevoke({
              schoolId: targetBranch.schoolId,
              personId: selectedRevocation.personId,
              reason: revokeReason,
              confirmation: revokeConfirmation,
            });
            if (revoked) {
              setRevokePersonId("");
              setRevokeReason("");
              setRevokeConfirmation("");
            }
          }}
        >
          <p className="text-sm font-semibold text-status-error-fg">
            Revoke {renderIdentity(`${selectedRevocation.personId}:revocation`, selectedRevocation.name)} from {renderIdentity(`${targetBranch.schoolId}:revocation`, formatBranchName(targetBranch, branches))}
          </p>
          <label className="block text-sm font-medium text-status-error-fg">
            Reason
            <textarea
              required
              minLength={8}
              maxLength={500}
              value={revokeReason}
              onChange={(event) => setRevokeReason(event.target.value)}
              className="mt-1 min-h-20 w-full rounded-lg border border-status-error-border bg-ui-surface p-2.5"
            />
          </label>
          <div className="block text-sm font-medium text-status-error-fg">
            <div id={`${confirmationId}-revoke`}>Type <span className="font-mono">{renderIdentity(`${targetBranch.schoolId}:revoke-confirmation`, targetBranch.slug)}</span> to confirm</div>
            <input
              required
              aria-labelledby={`${confirmationId}-revoke`}
              value={revokeConfirmation}
              onChange={(event) => setRevokeConfirmation(event.target.value)}
              className="mt-1 w-full rounded-lg border border-status-error-border bg-ui-surface p-2.5 font-mono"
            />
          </div>
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={pending || revokeConfirmation !== targetBranch.slug}
              className="rounded-lg bg-status-error-bg px-4 py-2 text-sm font-semibold text-status-error-fg disabled:opacity-50"
            >
              {pending ? "Saving…" : "Confirm revocation"}
            </button>
            <button
              type="button"
              onClick={() => setRevokePersonId("")}
              className="text-sm font-semibold text-ui-fg"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <p className="mt-4 text-xs text-ui-fg-muted">
        Group: <span className="font-mono">{renderIdentity("group-slug", groupSlug)}</span>. Revocation takes
        effect on the next authorized branch request; it does not delete the person.
      </p>
    </section>
  );
}
