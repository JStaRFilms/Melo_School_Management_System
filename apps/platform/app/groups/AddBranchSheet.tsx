"use client";

import { useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { formatBranchName } from "@school/shared";
import { PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspaceInputClass, workspacePrimaryClass } from "@school/ui";
import CreateBranchSheet from "./CreateBranchSheet";
import { GroupError, SlugConfirmation, groupFieldClass, groupHintClass, groupNoteClass, groups, type GroupOverview, type LinkableSchool } from "./group-ui";

type Props = { overview: GroupOverview; onClose: () => void };

export default function AddBranchSheet({ overview, onClose }: Props) {
  const [mode, setMode] = useState<"create" | "link">();
  const onBack = () => setMode(undefined);
  if (mode === "create") return <CreateBranchSheet overview={overview} onClose={onClose} onBack={onBack} />;
  if (mode === "link") return <LinkBranchSheet overview={overview} onClose={onClose} onBack={onBack} />;
  return (
    <WorkspaceDialog title="Add branch" description={<PlatformRedactable id={`${overview.group._id}:choose-add-branch`} kind="name" value={overview.group.name} />} placement="right" wide scrollBody onClose={onClose}>
      <div className="space-y-2">
        <button type="button" className={`${workspaceControlClass} w-full px-3 py-2.5 text-left`} onClick={() => setMode("create")}>
          <span className="w-full">
            <span className="block text-sm">Create new branch</span>
            <span className={groupHintClass}>Create and link a new campus. Choose who can access it before creating.</span>
          </span>
        </button>
        <button type="button" className={`${workspaceControlClass} w-full px-3 py-2.5 text-left`} onClick={() => setMode("link")}>
          <span className="w-full">
            <span className="block text-sm">Link existing school</span>
            <span className={groupHintClass}>Choose an active standalone school. Its current records and access stay in place.</span>
          </span>
        </button>
      </div>
    </WorkspaceDialog>
  );
}

function LinkBranchSheet({ overview, onClose, onBack }: Props & { onBack: () => void }) {
  const schools = usePaginatedQuery(groups.listLinkableSchools, {}, { initialNumItems: 50 });
  const { enabled } = useStreamPrivacy();
  const [schoolId, setSchoolId] = useState("");
  const [review, setReview] = useState<LinkableSchool>();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const link = useMutation(groups.linkBranchToGroup);
  const eligible = schools.results.filter((school) => school.status === "active" && !school.linked);
  const selected = eligible.find((school) => school.schoolId === schoolId);

  return (
    <WorkspaceDialog title={review ? "Review existing school link" : "Link existing school"} description={<PlatformRedactable id={`${overview.group._id}:link-branch`} kind="name" value={overview.group.name} />} placement="right" wide scrollBody onClose={onClose} closeDisabled={pending}>
      <form className="space-y-3" onSubmit={async (event) => {
        event.preventDefault();
        if (!review) {
          if (selected) setReview(selected);
          return;
        }
        if (pending || confirmation !== review.slug) return;
        setPending(true);
        setError("");
        try {
          await link({ groupId: overview.group._id, schoolId: review.schoolId, confirmation });
          appToast.success("Existing school linked.");
          onClose();
        } catch (error) {
          setError(getErrorMessage(error));
        } finally {
          setPending(false);
        }
      }}>
        {review ? (
          <WorkspaceDetail title="School to link" rows={[
            ["School", <PlatformRedactable id={`${review.schoolId}:link-branch-name`} kind="name" value={formatBranchName(review)} />],
            ["Slug", <PlatformRedactable id={`${review.schoolId}:link-branch-slug`} kind="name" value={review.slug} />],
            ["Group", <PlatformRedactable id={`${overview.group._id}:link-branch-group`} kind="name" value={overview.group.name} />],
          ]} />
        ) : (
          <>
            <label className={groupFieldClass}>School to link
              <select required value={selected?.schoolId ?? ""} onChange={(event) => setSchoolId(event.target.value)} className={workspaceInputClass}>
                <option value="">{schools.status === "LoadingFirstPage" ? "Loading schools…" : "Select an active standalone school"}</option>
                {eligible.map((school, index) => <option key={school.schoolId} value={school.schoolId}>{enabled ? `School ${index + 1}` : `${formatBranchName(school)} (${school.slug})`}</option>)}
              </select>
            </label>
            {schools.status === "CanLoadMore" && <button type="button" className={workspaceControlClass} onClick={() => schools.loadMore(50)}>Load more schools</button>}
            {schools.status === "LoadingMore" && <p role="status" className={groupHintClass}>Loading more schools…</p>}
            <p className={groupHintClass}>{schools.status === "Exhausted" && eligible.length === 0 ? "No active standalone schools are available." : "Only active schools not already in a group can be linked."}</p>
          </>
        )}
        <div className={groupNoteClass}>
          <strong>Existing access stays as it is</strong>
          <p>Linking doesn’t grant the group proprietor or other staff access. Manage any new access separately.</p>
        </div>
        {review && <fieldset disabled={pending}><SlugConfirmation slug={review.slug} value={confirmation} onChange={setConfirmation} /></fieldset>}
        {error && <GroupError message={error} />}
        <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={() => {
            if (!review) return onBack();
            setReview(undefined);
            setConfirmation("");
            setError("");
          }}>Back</button>
          <button type="submit" className={workspacePrimaryClass} disabled={pending || (review ? confirmation !== review.slug : !selected)}>
            {review ? (pending ? "Linking school…" : "Link school") : "Review link"}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
