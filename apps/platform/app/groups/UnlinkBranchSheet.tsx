"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { formatBranchName } from "@school/shared";
import { PlatformRedactable } from "@/StreamPrivacy";
import { getErrorMessage } from "@school/shared/toast";
import { MetricCard, StatusBadge, WorkspaceDialog, workspaceControlClass, workspaceInputClass } from "@school/ui";
import { GroupError, SlugConfirmation, groupDangerClass, groupFieldClass, groupHintClass, groupNoteClass, groups, type Campus, type GroupOverview } from "./group-ui";

type Preview = FunctionReturnType<typeof groups.previewUnlinkBranchFromGroup>;

export default function UnlinkBranchSheet({ campus, overview, onClose, onUnlinked }: { campus: Campus; overview: GroupOverview; onClose: () => void; onUnlinked: (archived: boolean) => void }) {
  const client = useConvex();
  const unlink = useMutation(groups.unlinkBranchFromGroup);
  const groupId = overview.group._id;
  const schoolId = campus.schoolId;
  const [preview, setPreview] = useState<Preview>();
  const [checkCount, setCheckCount] = useState(0);
  const [checking, setChecking] = useState(true);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestKey = useRef<string>();
  const willArchive = preview?.willArchiveGroup ?? (campus.isHeadquarters && overview.branches.length === 1);
  const title = willArchive ? "Unlink & archive group" : campus.isHeadquarters ? "Unlink headquarters" : "Unlink branch";
  const canUnlink = !checking && preview?.canUnlink === true && preview.blockers.length === 0;
  const canConfirm = canUnlink && confirmation === preview?.schoolSlug && reason.trim().length >= 8 && reason.trim().length <= 240;

  // Keep the reviewed token through a retry even if the first write committed but its receipt was lost.
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const result = await client.query(groups.previewUnlinkBranchFromGroup, { groupId, schoolId });
        if (current) setPreview(result);
      } catch (error) {
        if (current) setError(getErrorMessage(error));
      } finally {
        if (current) setChecking(false);
      }
    })();
    return () => { current = false; };
  }, [client, groupId, schoolId, checkCount]);

  function recheck() {
    setChecking(true);
    setPreview(undefined);
    setConfirmation("");
    setError("");
    requestKey.current = undefined;
    setCheckCount((count) => count + 1);
  }

  return (
    <WorkspaceDialog title={title} description={<PlatformRedactable id={`${schoolId}:unlink-campus`} kind="name" value={formatBranchName(campus, overview.branches)} />} placement="right" wide scrollBody onClose={onClose} closeDisabled={pending}>
      <form className="space-y-3" onSubmit={async (event) => {
        event.preventDefault();
        if (pending || !preview || !canConfirm) return;
        setPending(true);
        setError("");
        try {
          const idempotencyKey = requestKey.current ??= crypto.randomUUID();
          const result = await unlink({ groupId, schoolId, confirmation, reason: reason.trim(), review: preview.review, idempotencyKey });
          onUnlinked(result.archivedGroup);
        } catch (error) {
          setError(getErrorMessage(error));
        } finally {
          setPending(false);
        }
      }}>
        {checking && <p role="status" className={groupNoteClass}>Checking branch dependencies…</p>}
        {!checking && preview && !canUnlink && (
          <>
            <div className="space-y-2 rounded-lg border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg">
              <StatusBadge tone="warning" label="Blocked" />
              <h3 className="font-bold">{preview.isHeadquarters && preview.remainingBranchCount > 0 ? "Headquarters can’t be unlinked yet" : "This branch can’t be unlinked yet"}</h3>
              <ul className="list-disc space-y-1 pl-5">{preview.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>
            </div>
            {preview.isHeadquarters && preview.remainingBranchCount > 0 && (
              <div className={groupNoteClass}>
                <h3 className="font-bold">Other campuses</h3>
                <ul className="list-disc pl-5">{overview.branches.filter((branch) => branch.schoolId !== schoolId).map((branch) => <li key={branch.schoolId}><PlatformRedactable id={`${branch.schoolId}:unlink-other-campus`} kind="name" value={formatBranchName(branch, overview.branches)} /></li>)}</ul>
              </div>
            )}
          </>
        )}
        {canUnlink && preview && (
          <>
            <div className="space-y-2 rounded-lg border border-status-success-border bg-status-success-bg p-3 text-sm text-status-success-fg">
              <StatusBadge tone="success" label="No blockers found" />
              <p>Review the impact before confirming.</p>
            </div>
            <section aria-label="Impact summary" className="space-y-3 rounded-lg border border-ui-border p-3 text-sm">
              <h3 className="text-base font-bold">Impact summary</h3>
              <div className="grid grid-cols-2 gap-2">
                <MetricCard compact label="Remaining branches" value={preview.remainingBranchCount.toLocaleString()} />
                <MetricCard compact label="Staff at multiple branches" value={preview.multiBranchStaffCount.toLocaleString()} />
              </div>
              <ul className="list-disc space-y-1 pl-5">
                <li>This campus is removed from <PlatformRedactable id={`${groupId}:unlink-group`} kind="name" value={preview.groupName} />. The {willArchive ? "group will be archived because this is the last campus" : "group will remain active"}.</li>
                <li>{preview.clearsGroupInheritance ? "This campus stops inheriting group defaults." : "No inherited group overrides were found on this campus."}</li>
                <li>Access based on group membership ends. Explicit local school access stays in place.</li>
              </ul>
            </section>
            <div className={groupNoteClass}>
              <h3 className="font-bold">What stays</h3>
              <p>The school remains available as a standalone workspace. Students, grades, billing and other local records are not moved or deleted.</p>
            </div>
            <fieldset disabled={pending} className="space-y-3">
              <SlugConfirmation slug={preview.schoolSlug} value={confirmation} onChange={(value) => { setConfirmation(value); requestKey.current = undefined; setError(""); }} />
              <div className="space-y-1">
                <label className={groupFieldClass}>Reason for unlinking
                  <textarea rows={3} required minLength={8} maxLength={240} value={reason} onChange={(event) => { setReason(event.target.value); requestKey.current = undefined; setError(""); }} className={`${workspaceInputClass} py-2`} />
                </label>
                <p className={groupHintClass}>Enter 8–240 characters. The reason is saved in the audit log.</p>
              </div>
            </fieldset>
          </>
        )}
        {error && <GroupError message={error} />}
        <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-3">
          <button type="button" className={workspaceControlClass} disabled={pending} onClick={onClose}>Back to campuses</button>
          {!checking && (!canUnlink || !!error) && <button type="button" className={workspaceControlClass} disabled={pending} onClick={recheck}>Re-check</button>}
          <button type="submit" className={groupDangerClass} disabled={pending || !canConfirm}>{pending ? "Unlinking…" : title}</button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
