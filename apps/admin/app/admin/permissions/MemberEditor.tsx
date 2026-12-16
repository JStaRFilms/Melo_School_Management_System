"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { ChevronRight, LockKeyhole } from "lucide-react";
import { CAPABILITY_METADATA, canonicalPermissionKeys, getUserFacingErrorMessage } from "@school/shared";
import { useDirtyForm } from "@school/shared/drafts";
import { StatusBadge, StudentStatusAvatar, WorkspacePanel, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import type { Id } from "@school/convex/_generated/dataModel";
import { PermissionList, PermissionPicker } from "../components/CapabilityChecklist";
import { AccessChangeDetails, AccessChangeSummary, PermissionReviewFields } from "./PermissionReview";
import { StartingRoles } from "./StartingRoles";
import { DelegationReview } from "./DelegationReview";
import { isStartingRoleSelected, permissionDiff, rbac, staffTitle, startingRoleOptions, type Configuration, type Member, type PermissionDraft, type Workspace } from "./permission-workspace";

const filters = ["All", "Changed", "Sensitive"] as const;
const summaryLink = "flex min-h-11 cursor-pointer items-center text-xs font-extrabold text-ui-accent-fg hover:underline";

export function MemberEditor({ schoolId, branchName, member, workspace, initial, chooseStaff }: {
  schoolId: Id<"schools">;
  branchName: string;
  member: Member;
  workspace: Workspace;
  initial: Configuration;
  chooseStaff: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<PermissionDraft | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [legacyAcknowledged, setLegacyAcknowledged] = useState(false);
  const [review, setReview] = useState(false);
  const [delegation, setDelegation] = useState(false);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<(typeof filters)[number]>("All");
  const save = useMutation(rbac.saveMemberPermissions);
  const draft: PermissionDraft = snapshot && (!submitted || snapshot.revision === initial.revision) ? snapshot : initial;
  const stale = conflict || (!submitted && draft.revision !== initial.revision);
  const locked = pending || stale || (submitted && draft === snapshot) || !initial.editable;
  const roles = startingRoleOptions(workspace);
  const hasUnavailableRole = draft.roleTemplateIds.some(id => !roles.some(role => role._id === id));
  const factoryRoleCodes = draft.factoryRoleCodes?.length ? draft.factoryRoleCodes : undefined;
  const preview = useQuery(rbac.previewEffectiveCapabilities, locked || hasUnavailableRole ? "skip" : {
    schoolId, membershipId: member.membershipId, candidateRoleTemplateIds: draft.roleTemplateIds,
    ...(factoryRoleCodes && { candidateFactoryRoleCodes: factoryRoleCodes }),
    candidateDirectGrants: canonicalPermissionKeys(draft.grants), candidateDirectRestrictions: canonicalPermissionKeys(draft.restrictions),
  });
  const grants = canonicalPermissionKeys(draft.grants);
  const restrictions = canonicalPermissionKeys(draft.restrictions);
  const sameSet = (left: string[], right: string[]) => left.length === right.length && left.every(key => right.includes(key));
  const changed = Boolean(factoryRoleCodes) || draft.displayTitle.trim() !== initial.displayTitle || !sameSet(draft.roleTemplateIds, initial.roleTemplateIds) ||
    !sameSet(grants, canonicalPermissionKeys(initial.grants)) || !sameSet(restrictions, canonicalPermissionKeys(initial.restrictions));
  const dirty = !submitted && Boolean(changed || reason || legacyAcknowledged);
  const diff = preview === undefined ? undefined : permissionDiff(draft.effective, preview);
  const previewKey = preview === undefined ? null : JSON.stringify(canonicalPermissionKeys(preview).sort());
  const canSave = !locked && previewKey !== null && confirmation === previewKey && reason.trim().length >= 8 &&
    (!draft.legacyBaseline || legacyAcknowledged) && (changed || draft.legacyBaseline);
  const assignedCaps = canonicalPermissionKeys(roles.filter(role => isStartingRoleSelected(role, draft)).flatMap(role => role.capabilities));
  const authority = workspace.canConfigureTemplates ? null : canonicalPermissionKeys(workspace.ceiling ?? []);
  const canAssign = workspace.canConfigureTemplates && !initial.legacyBaseline &&
    (canonicalPermissionKeys(initial.effective).includes("staff.permissions.manage") || initial.ceiling.length > 0);
  const discard = () => {
    if (pending) throw new Error("Wait for the access save to finish.");
    setSnapshot(null); setSubmitted(false); setConflict(false); setMessage("");
    setReview(false); setReason(""); setConfirmation(null); setLegacyAcknowledged(false);
  };
  const requestDeparture = useDirtyForm({ name: `Access for ${member.name}`, isDirty: dirty || pending, discard });
  const change = (values: Partial<PermissionDraft>) => {
    setSnapshot({ ...draft, ...values }); setSubmitted(false); setConfirmation(null); setMessage("");
  };

  function setOverride(key: string, value: "grant" | "restrict" | "inherit") {
    change({
      grants: [...grants.filter(cap => cap !== key), ...(value === "grant" ? [key] : [])],
      restrictions: [...restrictions.filter(cap => cap !== key), ...(value === "restrict" ? [key] : [])],
    });
  }
  function stateFor(key: string) {
    const included = assignedCaps.includes(key);
    const removed = restrictions.includes(key);
    const added = grants.includes(key);
    return {
      checked: !removed && (included || added),
      status: removed ? "Removed from role" : added ? "Added extra" : included ? "Included by role" : "Off",
      disabled: authority !== null && (key === "staff.permissions.manage" || !authority.includes(key)),
      reset: removed || added ? () => setOverride(key, "inherit") : undefined,
    };
  }
  const pickerCatalog = canonicalPermissionKeys([...workspace.catalog, ...grants, ...restrictions]).filter(key =>
    filter === "Changed" ? grants.includes(key) || restrictions.includes(key) : filter !== "Sensitive" || CAPABILITY_METADATA.get(key)?.sensitive);

  return <section className="min-w-0 space-y-3">
    <div className="flex min-h-[66px] flex-wrap items-center gap-2.5 rounded-[14px] border border-ui-border bg-[color:var(--melo-nav-selected)] p-3">
      <StudentStatusAvatar name={member.name} photoUrl={null} status="neutral" className="size-10" />
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-lg font-extrabold leading-tight">{member.name}</h2>
        <p className="text-xs font-semibold text-ui-fg-muted">{staffTitle(member)} · {branchName}</p>
      </div>
      {chooseStaff}
      {!initial.editable && <StatusBadge label="Read only" icon={<LockKeyhole className="size-3" />} />}
      {initial.editable && canAssign && <button type="button" className={workspaceControlClass} disabled={locked} aria-haspopup="dialog" onClick={async () => {
        if (await requestDeparture({ kind: "close" })) setDelegation(true);
      }}>Can assign to others <ChevronRight className="size-3" aria-hidden="true" /></button>}
    </div>
    {!initial.editable ? <>
      <WorkspacePanel title={member.isProprietor ? "School ownership" : member.isSelf ? "Your access" : "Protected access"} compact>
        <p className="px-4 pb-4 text-sm text-ui-fg-muted">{member.isProprietor ?
          "The proprietor’s access comes from school ownership. It cannot be changed here." : member.isSelf ?
          "You can review your own access, but you can’t change it here." :
          "You can review this person’s access, but you don’t have permission to change it."}</p>
      </WorkspacePanel>
      <WorkspacePanel title="Current access" compact>
        <div className="px-4 pb-3"><PermissionList permissions={initial.effective} /></div>
      </WorkspacePanel>
    </> : <>
      {stale && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
        Access changed while you were editing. Reload access and review your changes again.
        <button type="button" className={workspaceControlClass} disabled={pending} onClick={discard}>Reload access</button>
      </div>}
      {message && <p role={submitted ? "status" : "alert"} className="rounded-lg border border-ui-border bg-ui-surface p-3 text-sm">{message}</p>}
      {!review ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ui-border bg-ui-surface p-2.5">
        <div>{diff ? <AccessChangeSummary diff={diff} /> : <p role="status" className="text-xs text-ui-fg-muted">{stale ? "Reload access to continue." : hasUnavailableRole ? "Review unavailable starting roles before saving." : submitted && draft === snapshot ? "Refreshing saved access…" : "Checking what will change…"}</p>}
          {dirty && <p className="text-xs text-ui-fg-muted">Nothing is saved yet</p>}
        </div>
        <button type="button" className={workspaceControlClass} disabled={locked} onClick={() => setReview(true)}>Review changes</button>
      </div> : <form onSubmit={async event => {
        event.preventDefault();
        if (!canSave) return;
        setPending(true); setMessage("");
        try {
          await save({ schoolId, targetMembershipId: member.membershipId, expectedRevision: draft.revision,
            displayTitle: draft.displayTitle, roleTemplateIds: draft.roleTemplateIds,
            ...(factoryRoleCodes && { factoryRoleCodes }), grants, restrictions, reason: reason.trim() });
          setSnapshot(draft); setSubmitted(true); setReview(false); setReason(""); setLegacyAcknowledged(false);
          setMessage("Access changes saved.");
        } catch (error) {
          const detail = getUserFacingErrorMessage(error, "");
          if (detail.startsWith("CONFLICT:")) setConflict(true);
          else setMessage("Couldn’t confirm the save. Check the current access before trying again.");
        } finally { setPending(false); setConfirmation(null); }
      }} className="rounded-[14px] border border-ui-border border-t-4 border-t-ui-accent-fg bg-ui-surface p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <h3 className="text-lg font-extrabold">What will change</h3>
          {diff && <AccessChangeSummary diff={diff} />}
        </div>
        {diff ? <AccessChangeDetails diff={diff} /> : !stale && <p role="status" className="text-sm text-ui-fg-muted">{hasUnavailableRole ? "Review unavailable starting roles before saving." : "Checking what will change…"}</p>}
        {draft.displayTitle.trim() !== initial.displayTitle && <p className="mt-2 text-sm">Job title after saving: {draft.displayTitle.trim() || "None"}</p>}
        {preview && <details className="my-2"><summary className={summaryLink}>View all permissions after saving</summary><PermissionList permissions={preview} /></details>}
        {draft.legacyBaseline && <div className="my-3 rounded-lg border border-dashed border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
          <p>Saving replaces this account’s older access setup, even if you only change the job title. The old setup can’t be restored here. If no permissions remain, this person will lose access to the pages that require them.</p>
          <label className="mt-2 flex items-start gap-2 font-semibold"><input type="checkbox" required className="mt-1 accent-ui-accent-fg" disabled={locked}
            checked={legacyAcknowledged} onChange={event => setLegacyAcknowledged(event.target.checked)} />I understand this replaces the older access setup.</label>
        </div>}
        <PermissionReviewFields reason={reason} onReason={value => { setReason(value); setConfirmation(null); }} confirmed={previewKey !== null && confirmation === previewKey}
          onConfirm={checked => setConfirmation(checked ? previewKey : null)} confirmLabel={`I reviewed ${member.name}’s access changes for this branch.`} disabled={locked || !diff} />
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="submit" className={workspacePrimaryClass} disabled={!canSave}>{pending ? "Saving…" : "Save access changes"}</button>
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={discard}>Discard draft</button>
        </div>
      </form>}
      <StartingRoles draft={draft} startingIds={initial.roleTemplateIds} roles={roles} allowed={authority} disabled={locked} onChange={change} />
      <WorkspacePanel title="2. Custom adjustments" compact description="See what comes with the starting roles and make exceptions for this person.">
        <div className="mt-2 border-t border-ui-border px-3.5 pb-3.5 pt-3">
          <PermissionPicker catalog={pickerCatalog} stateFor={stateFor} disabled={locked} legend="Custom adjustments"
            onToggle={(key, checked) => setOverride(key, checked === assignedCaps.includes(key) ? "inherit" : checked ? "grant" : "restrict")}
            filter={<div className="flex flex-wrap gap-1.5" role="group" aria-label="Show permissions">
              {filters.map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                className={`min-h-9 rounded-full border px-3 text-xs font-bold focus-visible:outline focus-visible:outline-ui-accent-fg ${filter === value ? "border-ui-accent-fg bg-[color:var(--melo-nav-selected)]" : "border-ui-border text-ui-fg-muted"}`}>{value}</button>)}
            </div>} />
        </div>
      </WorkspacePanel>
    </>}
    {delegation && canAssign && initial.editable && <DelegationReview schoolId={schoolId} member={member} initial={initial} catalog={workspace.catalog} onClose={() => setDelegation(false)} />}
  </section>;
}
