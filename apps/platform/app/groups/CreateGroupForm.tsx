"use client";

import Link from "next/link";
import { useState } from "react";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { formatBranchName } from "@school/shared";
import { PlatformPrivateFields, PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { PageHeader, WorkspacePanel, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import { GroupError, groupEyebrow, groupFieldClass, groupHintClass, groupNoteClass, groups, groupSlugPattern, suggestSlug } from "./group-ui";

export default function CreateGroupForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: Id<"schoolGroups">) => void }) {
  const { enabled } = useStreamPrivacy();
  const [name, setName] = useState("");
  const [customSlug, setCustomSlug] = useState<string>();
  const [schoolSelection, setSchoolSelection] = useState("");
  const [ownerSelection, setOwnerSelection] = useState("");
  const [reconciled, setReconciled] = useState<Id<"persons">>();
  const [pending, setPending] = useState<"create" | "reconcile">();
  const [error, setError] = useState("");
  const slug = customSlug ?? suggestSlug(name);
  const schools = usePaginatedQuery(groups.listLinkableSchools, {}, { initialNumItems: 50 });
  const eligibleSchools = schools.results.filter((school) => school.status === "active" && !school.linked);
  const headquarters = eligibleSchools.find((school) => school.schoolId === schoolSelection);
  const candidates = useQuery(groups.listProprietorCandidates, headquarters ? { schoolId: headquarters.schoolId } : "skip");
  const chosenCandidate = candidates?.find((candidate) => candidate.userId === ownerSelection)
    ?? (!ownerSelection && candidates?.length === 1 ? candidates[0] : undefined);
  const proprietorPersonId = chosenCandidate?.personId ?? reconciled;
  const create = useMutation(groups.createSchoolGroup);
  const reconcile = useAction(api.functions.platform.index.reconcileSchoolAdminIdentity);

  return (
    <>
      <button type="button" className="w-fit text-sm font-semibold text-ui-accent-fg underline underline-offset-4 disabled:opacity-50" disabled={!!pending} onClick={onCancel}>← School groups</button>
      <PageHeader tone="first-bell" eyebrow={groupEyebrow} title="Create a school group" description="Select an existing, active standalone school as the headquarters." />
      <WorkspacePanel title="Group details">
        <form className="space-y-3 p-3 sm:p-4" onSubmit={async (event) => {
          event.preventDefault();
          if (pending || !name.trim() || !headquarters || !proprietorPersonId) return;
          setPending("create");
          setError("");
          try {
            const { groupId } = await create({ name: name.trim(), slug, headquartersSchoolId: headquarters.schoolId, proprietorPersonId, confirmation: headquarters.slug });
            appToast.success("School group created.");
            onCreated(groupId);
          } catch (error) {
            setError(getErrorMessage(error));
          } finally {
            setPending(undefined);
          }
        }}>
          <fieldset disabled={!!pending} className="space-y-3">
            <PlatformPrivateFields label="group name and slug fields"><div className="grid gap-3 sm:grid-cols-2">
              <label className={groupFieldClass}>Group name<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className={workspaceInputClass} /></label>
              <label className={groupFieldClass}>Group slug<input required pattern={groupSlugPattern} maxLength={80} value={slug} onChange={(event) => setCustomSlug(event.target.value)} className={workspaceInputClass} /></label>
            </div></PlatformPrivateFields>
            <label className={groupFieldClass}>Headquarters campus
              <select required value={headquarters?.schoolId ?? ""} onChange={(event) => {
                setSchoolSelection(event.target.value);
                setOwnerSelection("");
                setReconciled(undefined);
                setError("");
              }} className={workspaceInputClass}>
                <option value="">{schools.status === "LoadingFirstPage" ? "Loading schools…" : "Select an active standalone school"}</option>
                {eligibleSchools.map((school, index) => <option key={school.schoolId} value={school.schoolId}>{enabled ? `School ${index + 1}` : `${formatBranchName(school)} (${school.slug})`}</option>)}
              </select>
            </label>
            {enabled && headquarters && <p className={groupHintClass}><PlatformRedactable id={`${headquarters.schoolId}:group-hq-review`} kind="name" value={`${formatBranchName(headquarters)} (${headquarters.slug})`} /></p>}
            {schools.status === "CanLoadMore" && <button type="button" className={workspaceControlClass} onClick={() => schools.loadMore(50)}>Load more schools</button>}
            {schools.status === "LoadingMore" && <p role="status" className={groupHintClass}>Loading more schools…</p>}
            {schools.status === "Exhausted" && eligibleSchools.length === 0 && <p className={groupHintClass}>No active standalone schools are available.</p>}
            {headquarters && (
              <>
                <label className={groupFieldClass}>Group proprietor
                  <select required value={chosenCandidate?.userId ?? ""} onChange={(event) => {
                    setOwnerSelection(event.target.value);
                    setReconciled(undefined);
                    setError("");
                  }} className={workspaceInputClass}>
                    <option value="">{candidates === undefined ? "Loading eligible administrators…" : "Select an administrator"}</option>
                    {candidates?.map((candidate, index) => <option key={candidate.userId} value={candidate.userId}>{enabled ? `Administrator ${index + 1}` : candidate.name}</option>)}
                  </select>
                </label>
                {enabled && chosenCandidate && <p className={groupHintClass}><PlatformRedactable id={`${chosenCandidate.userId}:group-proprietor-choice`} kind="name" value={chosenCandidate.name} /></p>}
                {candidates?.length === 0 && <p className={groupHintClass}>No active administrator. <Link className="font-semibold text-ui-accent-fg underline" href={`/schools/${headquarters.schoolId}/assign-admin`}>Assign an administrator</Link> first.</p>}
                {chosenCandidate && !proprietorPersonId && (
                  <div className={groupNoteClass}>
                    <p>Confirm this existing account before using it as group proprietor.</p>
                    <button type="button" className={workspaceControlClass} onClick={async () => {
                      setPending("reconcile");
                      setError("");
                      try {
                        const { personId } = await reconcile({ schoolId: headquarters.schoolId, userId: chosenCandidate.userId });
                        setReconciled(personId);
                        appToast.success("Administrator confirmed.");
                      } catch (error) {
                        setError(getErrorMessage(error));
                      } finally {
                        setPending(undefined);
                      }
                    }}>{pending === "reconcile" ? "Confirming…" : "Confirm administrator"}</button>
                  </div>
                )}
              </>
            )}
          </fieldset>
          <div className={groupNoteClass}>
            <strong>What happens next</strong>
            <p>The existing school becomes headquarters. Additional campuses can be added from within the group.</p>
          </div>
          {error && <GroupError message={error} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={workspaceControlClass} disabled={!!pending} onClick={onCancel}>Cancel</button>
            <button type="submit" className={workspacePrimaryClass} disabled={!!pending || !name.trim() || !slug || !headquarters || !proprietorPersonId}>{pending === "create" ? "Creating group…" : "Create group"}</button>
          </div>
        </form>
      </WorkspacePanel>
    </>
  );
}
