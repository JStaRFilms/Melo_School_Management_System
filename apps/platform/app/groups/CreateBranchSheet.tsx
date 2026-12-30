"use client";

import { useRef, useState, type ReactNode } from "react";
import { PlatformPrivateFields, PlatformRedactable } from "@/StreamPrivacy";
import { useAction, useMutation } from "convex/react";
import { formatBranchName } from "@school/shared";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import BranchInitialAccessFields, { startingAuthorityLabel, type InitialAccess } from "./BranchInitialAccessFields";
import { GroupError, SlugConfirmation, groupFieldClass, groupHintClass, groupNoteClass, groups, groupSlugPattern, suggestSlug, type GroupOverview } from "./group-ui";

export default function CreateBranchSheet({ overview, onClose, onBack }: { overview: GroupOverview; onClose: () => void; onBack: () => void }) {
  const [name, setName] = useState(overview.group.name);
  const [branchLabel, setBranchLabel] = useState("");
  const [customSlug, setCustomSlug] = useState<string>();
  const [access, setAccess] = useState<InitialAccess>({ kind: "proprietor_only" });
  const [reviewing, setReviewing] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef<string>();
  const create = useMutation(groups.createGroupBranch);
  const createWithAdmin = useAction(groups.createGroupBranchWithNewAdmin);
  const slug = customSlug ?? suggestSlug(`${name} ${branchLabel}`);
  const validDetails = !!name.trim() && new RegExp(`^${groupSlugPattern}$`).test(slug) && (
    access.kind === "proprietor_only" ||
    (access.kind === "existing_staff" && !!access.sourceSchoolId && !!access.staff) ||
    (access.kind === "new_admin" && !!access.adminName.trim() && !!access.adminEmail.trim() && !!access.temporaryPassword)
  );
  const sourceCampus = access.kind === "existing_staff" ? overview.branches.find((campus) => campus.schoolId === access.sourceSchoolId) : undefined;
  const groupId = overview.group._id;
  const reviewRows: [string, ReactNode][] = [
    ["School name", <PlatformRedactable id={`${groupId}:create-branch-name`} kind="name" value={name.trim()} />],
    ["Branch label", branchLabel.trim() ? <PlatformRedactable id={`${groupId}:create-branch-label`} kind="name" value={branchLabel.trim()} /> : "None"],
    ["Slug", <PlatformRedactable id={`${groupId}:create-branch-slug`} kind="name" value={slug} />],
    ["Group proprietor", overview.proprietor?.name ? <PlatformRedactable id={`${groupId}:create-branch-proprietor`} kind="name" value={overview.proprietor.name} /> : "Unavailable"],
  ];
  if (access.kind === "proprietor_only") reviewRows.push(["Additional access", "None"]);
  if (access.kind === "existing_staff") reviewRows.push(
    ["Existing staff member", access.staff && <>
      <PlatformRedactable id={`${access.staff.personId}:create-branch-staff`} kind="name" value={access.staff.name} /> ·{" "}
      <PlatformRedactable id={`${access.staff.personId}:create-branch-staff`} kind="email" value={access.staff.email} />
    </>],
    ["Source campus", sourceCampus ? <PlatformRedactable id={`${sourceCampus.schoolId}:create-branch-source`} kind="name" value={formatBranchName(sourceCampus, overview.branches)} /> : "Unavailable"],
    ["Branch role", access.role],
  );
  if (access.kind === "new_admin") reviewRows.push(["New administrator", <>
    <PlatformRedactable id={`${groupId}:create-branch-admin`} kind="name" value={access.adminName.trim()} /> ·{" "}
    <PlatformRedactable id={`${groupId}:create-branch-admin`} kind="email" value={access.adminEmail.trim()} />
  </>]);
  if (access.kind !== "proprietor_only") reviewRows.push(["Starting authority", startingAuthorityLabel(access)], ["Job title", access.displayTitle.trim() || "Not specified"]);

  function invalidateIntent() {
    requestKey.current = undefined;
    setError("");
  }

  return (
    <WorkspaceDialog title={reviewing ? "Review new branch" : "Create new branch"} description={<PlatformRedactable id={`${groupId}:create-branch-group`} kind="name" value={overview.group.name} />} placement="right" wide scrollBody onClose={onClose} closeDisabled={pending}>
      <form className="space-y-4" onSubmit={async (event) => {
        event.preventDefault();
        if (pending || !validDetails) return;
        if (!reviewing) {
          setReviewing(true);
          return;
        }
        if (confirmation !== slug) return;
        setPending(true);
        setError("");
        try {
          // Allocate once per edited intent, not once per network attempt.
          const idempotencyKey = requestKey.current ??= crypto.randomUUID();
          const fields = { groupId: overview.group._id, name: name.trim(), branchLabel: branchLabel.trim() || undefined, slug, confirmation, idempotencyKey };
          if (access.kind === "new_admin") {
            await createWithAdmin({ ...fields, adminName: access.adminName.trim(), adminEmail: access.adminEmail.trim(), temporaryPassword: access.temporaryPassword, startingAuthority: access.startingAuthority, displayTitle: access.displayTitle.trim() || undefined });
          } else if (access.kind === "existing_staff") {
            if (!access.sourceSchoolId || !access.staff) return;
            await create({ ...fields, initialAccess: { kind: access.kind, sourceSchoolId: access.sourceSchoolId, personId: access.staff.personId, role: access.role, startingAuthority: access.startingAuthority, displayTitle: access.displayTitle.trim() || undefined } });
          } else {
            await create({ ...fields, initialAccess: { kind: "proprietor_only" } });
          }
          appToast.success("Branch created and linked.");
          setAccess({ kind: "proprietor_only" });
          onClose();
        } catch (error) {
          setError(getErrorMessage(error));
        } finally {
          setPending(false);
        }
      }}>
        {reviewing ? (
          <>
            <WorkspaceDetail title="Branch to create" rows={reviewRows} />
            <div className={groupNoteClass}>
              <strong>Creates an active campus in this group</strong>
              <p>The proprietor keeps headquarters access and gains access to this campus. Students, grades, billing and other school records aren’t copied.</p>
            </div>
            <fieldset disabled={pending}><SlugConfirmation slug={slug} value={confirmation} onChange={(value) => { setConfirmation(value); invalidateIntent(); }} /></fieldset>
            <p className={groupHintClass}>The server checks availability and access when you submit.</p>
          </>
        ) : (
          <>
            <fieldset className="space-y-3">
              <legend className="mb-1 text-base font-bold">1. Branch details</legend>
              <PlatformPrivateFields label="branch name, label and slug fields">
                <label className={groupFieldClass}>School name<input required maxLength={120} value={name} onChange={(event) => { setName(event.target.value); invalidateIntent(); }} className={workspaceInputClass} /></label>
                <div className="space-y-1">
                  <label className={groupFieldClass}>Branch label (optional)<input maxLength={60} placeholder="e.g. Lekki Campus" value={branchLabel} onChange={(event) => { setBranchLabel(event.target.value); invalidateIntent(); }} className={workspaceInputClass} /></label>
                  <p className={groupHintClass}>Shown in the branch switcher.</p>
                </div>
                <div className="space-y-1">
                  <label className={groupFieldClass}>Branch slug<input required maxLength={80} pattern={groupSlugPattern} autoCapitalize="none" spellCheck={false} value={slug} onChange={(event) => { setCustomSlug(event.target.value); invalidateIntent(); }} className={workspaceInputClass} /></label>
                  <p className={groupHintClass}>Suggested from the school name and label. Use lowercase letters, numbers and hyphens.</p>
                </div>
              </PlatformPrivateFields>
            </fieldset>
            <BranchInitialAccessFields overview={overview} access={access} onChange={(next) => { setAccess(next); invalidateIntent(); }} />
          </>
        )}
        {error && <GroupError message={error} />}
        <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={() => {
            if (!reviewing) return onBack();
            setReviewing(false);
            setError("");
          }}>Back</button>
          <button type="submit" className={workspacePrimaryClass} disabled={pending || !validDetails || (reviewing && slug !== confirmation)}>
            {reviewing ? (pending ? "Creating branch…" : "Create branch") : "Review branch"}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
