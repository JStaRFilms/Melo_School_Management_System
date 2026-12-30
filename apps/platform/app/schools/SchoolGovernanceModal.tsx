"use client";

import { PlatformRedactable, useStreamPrivacy } from "@/StreamPrivacy";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { appToast, getErrorMessage } from "@school/shared/toast";
import { workspaceInputClass } from "@school/ui";
import { PlatformSheet, SheetFooterButtons, sheetPrimaryButton, sheetSecondaryButton } from "./PlatformSheet";
import { primaryAdminAccess, schoolAuthorityLabels, SchoolGovernanceFields, type SchoolAuthority } from "./SchoolGovernanceFields";

const governance = api.functions.platform.schoolGovernance;
type Preview = FunctionReturnType<typeof governance.previewStandaloneSchoolGovernanceRole>;
type Selection = FunctionArgs<typeof governance.previewStandaloneSchoolGovernanceRole>;

export function SchoolGovernanceModal({ school, onClose }: {
  school: { _id: Id<"schools">; name: string; adminUserId: string | null };
  onClose: () => void;
}) {
  const client = useConvex();
  const save = useMutation(governance.assignStandaloneSchoolGovernanceRole);
  const [cursor, setCursor] = useState<string | null>(null);
  const { enabled } = useStreamPrivacy();
  const [selectedId, setSelectedId] = useState(school.adminUserId ?? "");
  const [edits, setEdits] = useState<{ authority?: SchoolAuthority; title?: string }>({});
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<{ selection: Selection; preview: Preview; idempotencyKey: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const roster = useQuery(governance.getSchoolGovernanceStaff, { schoolId: school._id, cursor });
  const selected = roster?.staff.find(person => person._id === selectedId && person.administrator);
  const startingAuthority = edits.authority ?? selected?.currentAuthority ?? "primary_admin";
  const displayTitle = edits.title ?? selected?.displayTitle ?? "";
  const canEdit = Boolean(roster?.active && !roster.groupManaged);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || !canEdit) return;
    if (review && reason.trim().length < 8) return;
    const selection = review?.selection ?? {
      schoolId: school._id, userId: selected._id, startingAuthority, displayTitle: displayTitle.trim() || undefined,
    };
    setError("");
    setBusy(true);
    try {
      if (!review) {
        const preview = await client.query(governance.previewStandaloneSchoolGovernanceRole, selection);
        setReview({ selection, preview, idempotencyKey: crypto.randomUUID() });
        return;
      }
      await save({ ...selection, reason: reason.trim(), confirmation: "CONFIRM", review: review.preview.review, idempotencyKey: review.idempotencyKey });
      appToast.success(selection.startingAuthority === "primary_admin" ? "Primary Admin role saved" : "School Owner role saved");
      onClose();
    } catch (failure) {
      setError(getErrorMessage(failure, "Couldn’t complete the role change. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function backOrClose() {
    if (!review) {
      onClose();
      return;
    }
    setReview(undefined);
    setError("");
  }

  return (
    <PlatformSheet title="Owner & Admin roles" subtitle={<PlatformRedactable id={`${school._id}:governance`} value={school.name} kind="name" />} labelledBy="school-governance-title" maxWidth="lg"
      onClose={onClose} dismissDisabled={busy} footer={
        <SheetFooterButtons>
          <button type="button" className={sheetSecondaryButton} disabled={busy}
            onClick={backOrClose}>{review ? "Back" : "Cancel"}</button>
          {canEdit && <button type="submit" form="school-governance-form"
            className={`${sheetPrimaryButton} bg-ui-accent text-ui-accent-contrast hover:brightness-95`}
            disabled={busy || !selected || (Boolean(review) && reason.trim().length < 8)}>
            {busy ? (review ? "Saving…" : "Preparing review…") : review ? "Confirm role change" : "Review role change"}
          </button>}
        </SheetFooterButtons>
      }>
      {roster === undefined ? <p role="status" className="text-sm text-ui-fg-muted">Loading school staff…</p> :
        roster === null ? <p className="text-sm text-ui-fg-muted">This school could not be found.</p> :
        roster.groupManaged ? <p className="text-sm text-ui-fg">This school belongs to a school group. Manage its governance in <Link href="/groups" className="font-semibold text-ui-accent-fg underline">Groups</Link>.</p> :
        !roster.active ? <p className="text-sm text-ui-fg-muted">You can only change governance roles for an active school.</p> : (
          <form id="school-governance-form" onSubmit={submit} className="space-y-4">
            {review ? (
              <>
                <div className="space-y-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-4 text-sm text-ui-fg">
                  <p>Role for <strong><PlatformRedactable id={`${review.selection.userId}:governance-review`} value={review.preview.name} kind="name" /></strong>: {schoolAuthorityLabels[review.selection.startingAuthority]}</p>
                  <p>Job title: {review.preview.title}</p>
                  {review.selection.startingAuthority === "primary_admin" && <p>{primaryAdminAccess}</p>}
                  {review.preview.formerOwnerName && <p><strong><PlatformRedactable id={`${school._id}:former-owner`} value={review.preview.formerOwnerName} kind="name" /></strong> will lose owner access and keep any other assigned roles.</p>}
                </div>
                <label className="block space-y-1.5 text-sm font-semibold text-ui-fg">
                  <span>Reason for the change</span>
                  <textarea rows={3} className={`${workspaceInputClass} py-2`} value={reason} onChange={event => setReason(event.target.value)}
                    required minLength={8} maxLength={240} disabled={busy} aria-describedby="school-governance-reason" />
                </label>
                <p id="school-governance-reason" className="text-xs text-ui-fg-muted">Record the approved school request or ownership evidence. Use at least 8 characters.</p>
              </>
            ) : (
              <>
                <label className="block space-y-1.5 text-sm font-semibold text-ui-fg">
                  <span>School administrator</span>
                  <select className={workspaceInputClass} value={selected?._id ?? ""} disabled={busy}
                    onChange={event => { setSelectedId(event.target.value); setEdits({}); setError(""); }}>
                    <option value="">Choose an administrator</option>
                    {roster.staff.map((person, index) => (
                      <option key={person._id} value={person._id} disabled={!person.administrator}>
                        {enabled ? `Staff member ${index + 1}` : `${person.name} (${person.email})`}{!person.administrator ? " · Not an administrator" :
                          person.currentAuthority === "primary_admin" ? " · Primary Admin" :
                          person.currentAuthority === "proprietor" ? ` · ${schoolAuthorityLabels.proprietor}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {selected && (
                  <section aria-label="Current role and job title" className="space-y-2 rounded-xl border border-ui-border bg-ui-surface-subtle p-3 text-sm text-ui-fg">
                    <h3 className="font-extrabold">Current role and job title</h3>
                    <p>Current role: {selected.currentAuthority ? schoolAuthorityLabels[selected.currentAuthority] : "Not assigned yet"}</p>
                    {selected.displayTitle && <p className="border-t border-ui-border pt-2">Current job title: {selected.displayTitle}</p>}
                  </section>
                )}
                {!roster.staff.some(person => person.administrator) && <p className="text-xs text-ui-fg-muted">No active administrators on this page.</p>}
                {(cursor || roster.nextCursor) && <div className="flex gap-2">
                  {cursor && <button type="button" className={sheetSecondaryButton} onClick={() => setCursor(null)} disabled={busy}>First page</button>}
                  {roster.nextCursor && <button type="button" className={sheetSecondaryButton} onClick={() => setCursor(roster.nextCursor)} disabled={busy}>More staff</button>}
                </div>}
                <SchoolGovernanceFields authority={startingAuthority} title={displayTitle} disabled={busy || !selected}
                  onAuthority={authority => { setEdits(current => ({ ...current, authority })); setError(""); }}
                  onTitle={title => setEdits(current => ({ ...current, title }))} />
              </>
            )}
            {error && <p role="alert" className="text-sm text-status-error-fg">{error}</p>}
          </form>
        )}
    </PlatformSheet>
  );
}
